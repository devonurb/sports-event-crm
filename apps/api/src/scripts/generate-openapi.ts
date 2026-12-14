import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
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
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
  const env = app.get<Env>(ENV);
  configureApp(app, env);
  const document = buildOpenApiDocument(app, env);
  const out = resolve(process.argv[2] ?? 'openapi.json');
  writeFileSync(out, JSON.stringify(document, null, 2) + '\n');
  await app.close();
  console.log(`OpenAPI gravado em ${out}`);
}

void generate();
