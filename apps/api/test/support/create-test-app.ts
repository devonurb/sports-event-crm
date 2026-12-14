import type { Type } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { configureApp, serveOpenApi } from '../../src/bootstrap';
import { ENV, type Env } from '../../src/config/env';
import { PrismaService } from '../../src/database/prisma.service';
import { applyTestEnv } from './test-env';

export interface TestAppOptions {
  controllers?: Type<unknown>[];
  /** Substitui o Prisma (testes unitários sem banco). */
  prisma?: Partial<PrismaService>;
}

export async function createTestApp({ controllers = [], prisma }: TestAppOptions = {}) {
  applyTestEnv();
  const builder = Test.createTestingModule({ imports: [AppModule, DiscoveryModule], controllers });
  if (prisma) builder.overrideProvider(PrismaService).useValue(prisma);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
  const env = app.get<Env>(ENV);
  configureApp(app, env);
  serveOpenApi(app, env);
  await app.init();
  return app;
}
