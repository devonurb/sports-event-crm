import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AppModule } from '../app.module';
import { buildOpenApiDocument, configureApp } from '../bootstrap';
import { ENV, type Env } from '../config/env';

/**
 * Gera o OpenAPI sem subir servidor nem conectar ao banco (o Prisma conecta só na primeira consulta).
 * Uso: node dist/scripts/generate-openapi.js <arquivo de saída>
 */
async function generate(): Promise<void> {
  process.env.APP_DATABASE_URL ??= 'postgresql://openapi:openapi@localhost:5432/openapi';
  process.env.LOG_LEVEL ??= 'silent';
  // Valores descartáveis: o gerador não abre conexão com Redis nem cifra nada.
  process.env.REDIS_URL ??= 'redis://127.0.0.1:6379';
  process.env.ENCRYPTION_KEYS ??= `1:${randomBytes(32).toString('base64')}`;
  process.env.DOCUMENT_HASH_KEYS ??= `1:${randomBytes(32).toString('base64')}`;
  process.env.CSRF_SECRET ??= randomBytes(32).toString('base64url');
  process.env.PASSWORD_BREACH_CHECK ??= 'off';
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: false,
    abortOnError: false,
  });
  const env = app.get<Env>(ENV);
  configureApp(app, env);
  const document = buildOpenApiDocument(app, env);
  const out = resolve(process.argv[2] ?? 'openapi.json');
  writeFileSync(out, JSON.stringify(document, null, 2) + '\n');
  await app.close();
  console.log(`OpenAPI gravado em ${out}`);
}

generate().catch((err: unknown) => {
  console.error(`Falha ao gerar o OpenAPI: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
