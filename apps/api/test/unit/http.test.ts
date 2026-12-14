import { Body, Controller, Get, Post } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { moneySchema } from '@crm/validation';
import { Public, RequirePermission } from '../../src/common/access/access.decorators';
import { findUndeclaredRoutes } from '../../src/common/access/route-coverage';
import { ApiError } from '../../src/common/errors/api-error';
import { Browser } from '../support/browser';
import { createTestApp } from '../support/create-test-app';
import { TEST_ORIGIN } from '../support/test-env';

class EchoDto extends createZodDto(z.strictObject({ name: z.string().min(1), price: moneySchema })) {}

@Controller('_test')
class ProbeController {
  @Public()
  @Post('echo')
  echo(@Body() body: EchoDto) {
    return body;
  }

  @Public()
  @Get('sold-out')
  soldOut() {
    throw new ApiError('SOLD_OUT', 'A divisão 10 km esgotou.');
  }

  @Public()
  @Get('boom')
  boom() {
    throw new Error('falha interna com maria@example.com e senha');
  }

  @RequirePermission('events.read')
  @Get('protected')
  protectedRoute() {
    return { secret: true };
  }

  @Get('forgotten')
  forgotten() {
    return { leaked: true };
  }
}

const PROBLEM_JSON = /application\/problem\+json/;

describe('HTTP: envelope, erros e acesso', () => {
  let app: NestExpressApplication;
  let dbUp = true;

  beforeAll(async () => {
    app = await createTestApp({
      controllers: [ProbeController],
      prisma: {
        $queryRaw: (async () => {
          if (!dbUp) throw new Error('banco fora');
          return [{ '?column?': 1 }];
        }) as never,
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('saúde responde com envelope e requestId', async () => {
    dbUp = true;
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({
      data: { status: 'ok', version: '0.0.0', checks: { database: 'ok' } },
      meta: { requestId: res.headers['x-request-id'] },
    });
    expect(res.headers['x-request-id']).toMatch(/^req_[0-9a-f-]{36}$/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('saúde devolve 503 quando o banco cai', async () => {
    dbUp = false;
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(503);
    expect(res.body.data.checks.database).toBe('error');
    dbUp = true;
  });

  it('reaproveita X-Request-Id seguro e troca o inseguro', async () => {
    const ok = await request(app.getHttpServer()).get('/api/v1/health').set('X-Request-Id', 'cliente-123');
    expect(ok.headers['x-request-id']).toBe('cliente-123');
    const bad = await request(app.getHttpServer()).get('/api/v1/health').set('X-Request-Id', 'a b<script>');
    expect(bad.headers['x-request-id']).toMatch(/^req_/);
  });

  it('rota inexistente → 404 Problem Details sem mensagem interna', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/nao-existe').expect(404);
    expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
    expect(res.body).toEqual({
      type: 'https://docs.sportscrm.app/errors/NOT_FOUND',
      title: 'Recurso não encontrado',
      status: 404,
      code: 'NOT_FOUND',
      requestId: res.headers['x-request-id'],
    });
    expect(JSON.stringify(res.body)).not.toContain('Cannot GET');
  });

  it('validação: campo inválido e campo desconhecido → 400 com caminhos', async () => {
    const browser = await new Browser(app).primeCsrf();
    const res = await browser.post('/_test/echo', {
      name: '',
      price: { amount: 10.5, currency: 'BRL' },
      extra: 1,
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    const paths = res.body.errors.map((e: { path: string }) => e.path).sort();
    expect(paths).toEqual(expect.arrayContaining(['name', 'price.amount']));
    expect(res.body.errors.some((e: { code: string }) => e.code === 'unrecognized_keys')).toBe(true);
  });

  it('corpo válido passa e volta no envelope', async () => {
    const body = { name: 'Corrida', price: { amount: 9000, currency: 'BRL' } };
    const browser = await new Browser(app).primeCsrf();
    const res = await browser.post('/_test/echo', body);
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual(body);
  });

  it('JSON malformado → 400 Problem Details', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/_test/echo')
      .set('Content-Type', 'application/json')
      .send('{"name": ')
      .expect(400);
    expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('corpo acima de 1 MB → 413', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/_test/echo')
      .send({ name: 'x'.repeat(1_100_000), price: { amount: 1, currency: 'BRL' } })
      .expect(413);
    expect(res.body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('ApiError vira Problem Details com o código estável', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/_test/sold-out').expect(409);
    expect(res.body).toMatchObject({ code: 'SOLD_OUT', status: 409, detail: 'A divisão 10 km esgotou.' });
  });

  it('erro inesperado → 500 só com requestId, sem detalhe interno', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/_test/boom').expect(500);
    expect(res.body).toEqual({
      type: 'https://docs.sportscrm.app/errors/INTERNAL_ERROR',
      title: 'Erro interno',
      status: 500,
      code: 'INTERNAL_ERROR',
      requestId: res.headers['x-request-id'],
    });
  });

  it('negado por padrão: rota com permissão exige sessão; rota sem declaração é bloqueada', async () => {
    const protectedRes = await request(app.getHttpServer()).get('/api/v1/_test/protected').expect(401);
    expect(protectedRes.body.code).toBe('UNAUTHENTICATED');
    const forgotten = await request(app.getHttpServer()).get('/api/v1/_test/forgotten').expect(403);
    expect(forgotten.body.code).toBe('FORBIDDEN');
    expect(JSON.stringify(forgotten.body)).not.toContain('leaked');
  });

  it('CSRF: sem token, token de outra origem ou origem não permitida → 403', async () => {
    const body = { name: 'Corrida', price: { amount: 9000, currency: 'BRL' } };
    const noToken = await request(app.getHttpServer())
      .post('/api/v1/_test/echo')
      .set('Origin', TEST_ORIGIN)
      .send(body);
    expect(noToken.status).toBe(403);
    expect(noToken.body.code).toBe('CSRF_FAILED');

    const browser = await new Browser(app).primeCsrf();
    browser.sendCsrfHeader = false;
    expect((await browser.post('/_test/echo', body)).body.code).toBe('CSRF_FAILED');

    browser.sendCsrfHeader = true;
    browser.origin = 'https://atacante.example';
    expect((await browser.post('/_test/echo', body)).body.code).toBe('CSRF_FAILED');

    browser.origin = null;
    expect((await browser.post('/_test/echo', body)).body.code).toBe('CSRF_FAILED');

    // Token forjado com o formato certo mas sem o HMAC do servidor.
    browser.origin = TEST_ORIGIN;
    browser.cookies.set('__Host-csrf', 'abc.def');
    expect((await browser.post('/_test/echo', body)).body.code).toBe('CSRF_FAILED');
  });

  it('cookies de sessão e CSRF com prefixo __Host- e atributos seguros', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/auth/csrf').expect(200);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!;
    expect(cookie).toMatch(/^__Host-csrf=/);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).not.toMatch(/Domain=/);
    expect(res.body.data.csrfToken).toBe(decodeURIComponent(cookie.split(';')[0]!.split('=')[1]!));
  });

  it('cobertura de rotas detecta a rota esquecida', () => {
    expect(findUndeclaredRoutes(app)).toEqual([{ controller: 'ProbeController', handler: 'forgotten' }]);
  });

  it('OpenAPI 3.1 publicado com o envelope documentado', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/openapi.json').expect(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(res.body.paths['/api/v1/health']).toBeDefined();
  });
});

describe('cobertura de rotas da aplicação real', () => {
  it('toda rota declara @Public, @Authenticated ou @RequirePermission', async () => {
    const app = await createTestApp({ prisma: {} });
    try {
      expect(findUndeclaredRoutes(app)).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
