import { Prisma, PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    appDatabaseUrl: string;
    workerDatabaseUrl: string;
  }
}

const TEMP_DB = /^crm_it_[0-9a-f]{12}$/;

/**
 * Cria um banco TEMPORÁRIO e exclusivo desta execução, aplica as migrações reais com `migrate deploy`
 * (não destrutivo) e, no fim, apaga somente esse banco. Nenhum banco existente é limpo ou recriado:
 * apontar DATABASE_URL para um banco com dados não os afeta.
 *
 * DATABASE_URL: papel migrator (com CREATEDB). APP_DATABASE_URL: papel de login da aplicação (crm_app).
 * WORKER_DATABASE_URL: papel do worker (crm_worker). REDIS_URL: Redis de teste (use um banco lógico só de teste).
 * Os dois só fornecem servidor e credenciais; o nome do banco é substituído pelo temporário.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  for (const name of ['DATABASE_URL', 'APP_DATABASE_URL', 'WORKER_DATABASE_URL', 'REDIS_URL']) {
    if (!process.env[name]) throw new Error(`${name} é obrigatório para os testes de integração`);
  }
  const name = `crm_it_${randomBytes(6).toString('hex')}`;
  if (!TEMP_DB.test(name)) throw new Error('nome de banco temporário inválido');

  const admin = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  // Identificador não pode ser parâmetro; o nome é gerado aqui e validado pela expressão acima.
  await admin.$executeRaw(Prisma.sql([`CREATE DATABASE "${name}"`]));

  const withDb = (raw: string) => {
    const url = new URL(raw);
    url.pathname = `/${name}`;
    return url.toString();
  };
  const databaseUrl = withDb(process.env.DATABASE_URL!);
  const appDatabaseUrl = withDb(process.env.APP_DATABASE_URL!);
  const workerDatabaseUrl = withDb(process.env.WORKER_DATABASE_URL!);

  execFileSync(resolve(__dirname, '../../node_modules/.bin/prisma'), ['migrate', 'deploy'], {
    cwd: resolve(__dirname, '../..'),
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });

  project.provide('databaseUrl', databaseUrl);
  project.provide('appDatabaseUrl', appDatabaseUrl);
  project.provide('workerDatabaseUrl', workerDatabaseUrl);

  return async () => {
    if (TEMP_DB.test(name))
      await admin.$executeRaw(Prisma.sql([`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`]));
    await admin.$disconnect();
  };
}
