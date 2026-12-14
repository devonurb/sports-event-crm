import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import type { Env } from './config/env';

export const API_PREFIX = 'api/v1';

/** Configuração HTTP comum a `main.ts`, aos testes e ao gerador de OpenAPI. */
export function configureApp(app: NestExpressApplication, env: Env): void {
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix(API_PREFIX);
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // Limite de corpo JSON (API §12); uploads usam rotas próprias.
  app.useBodyParser('json', { limit: '1mb' });
  // Sem segredo: os cookies não são assinados; a sessão é um token opaco validado no banco.
  app.use(cookieParser());
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );
  app.use((_req: unknown, res: { setHeader(name: string, value: string): void }, next: () => void) => {
    // Respostas da API nunca são cacheadas por intermediários; rotas públicas sobrescrevem no S4.
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.enableCors({
    origin: env.CORS_ORIGINS,
    credentials: true,
    exposedHeaders: ['X-Request-Id', 'ETag', 'Retry-After', 'Idempotent-Replayed'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Request-Id', 'Idempotency-Key', 'If-Match'],
  });
  app.enableShutdownHooks();
}

export function buildOpenApiDocument(app: INestApplication, env: Env): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Sports Event CRM API')
    .setDescription('Contrato da API. Convenções em docs/04-API/API-SPECIFICATION.md.')
    .setVersion(env.APP_VERSION)
    .setOpenAPIVersion('3.1.0')
    .build();
  return cleanupOpenApiDoc(SwaggerModule.createDocument(app, config), { version: '3.1' });
}

export function serveOpenApi(app: INestApplication, env: Env): void {
  const document = buildOpenApiDocument(app, env);
  // JSON sempre disponível (o frontend e as integrações geram clientes); a interface só fora de produção.
  SwaggerModule.setup(`${API_PREFIX}/docs`, app, document, {
    jsonDocumentUrl: `${API_PREFIX}/openapi.json`,
    swaggerUiEnabled: env.NODE_ENV !== 'production',
  });
}
