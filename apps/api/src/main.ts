import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp, serveOpenApi } from './bootstrap';
import { ENV, type Env } from './config/env';

async function main(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  const env = app.get<Env>(ENV);
  configureApp(app, env);
  serveOpenApi(app, env);
  await app.listen(env.PORT);
}

void main();
