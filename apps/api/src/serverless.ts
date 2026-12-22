import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppModule } from './app.module';
import { configureApp, serveOpenApi } from './bootstrap';
import { ENV, type Env } from './config/env';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

let handler: Promise<Handler> | undefined;

/**
 * Entrada para hospedagem serverless (Vercel, S5-11): a mesma aplicação de `main.ts`, inicializada uma vez por
 * instância e reaproveitada entre requisições. Falha na subida não fica em cache: a próxima requisição tenta de novo.
 */
export function getHandler(): Promise<Handler> {
  handler ??= (async () => {
    const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
    const env = app.get<Env>(ENV);
    configureApp(app, env);
    serveOpenApi(app, env);
    await app.init();
    return app.getHttpAdapter().getInstance() as Handler;
  })().catch((err: unknown) => {
    handler = undefined;
    throw err;
  });
  return handler;
}
