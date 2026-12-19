import type { INestApplication } from '@nestjs/common';
import request, { type Response, type Test } from 'supertest';
import { TEST_ORIGIN } from './test-env';

/**
 * Cliente HTTP que se comporta como o navegador do painel: guarda cookies (inclusive `Secure`, que o
 * supertest não reenviaria por HTTP), envia `Origin` e copia o cookie CSRF para o cabeçalho.
 */
export class Browser {
  readonly cookies = new Map<string, string>();
  origin: string | null = TEST_ORIGIN;
  sendCsrfHeader = true;

  constructor(private readonly app: INestApplication) {}

  private absorb(res: Response): Response {
    const setCookie = res.headers['set-cookie'] as unknown as string[] | undefined;
    for (const raw of setCookie ?? []) {
      const [pair, ...attrs] = raw.split(';');
      const eq = pair!.indexOf('=');
      const name = pair!.slice(0, eq).trim();
      const value = decodeURIComponent(pair!.slice(eq + 1).trim());
      const expired = attrs.some(
        (a) => /expires=thu, 01 jan 1970/i.test(a.trim()) || /max-age=0/i.test(a.trim()),
      );
      if (expired || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  private decorate(test: Test, unsafe: boolean): Test {
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
    if (cookie) test.set('Cookie', cookie);
    if (unsafe && this.origin) test.set('Origin', this.origin);
    const csrf = this.cookies.get('__Host-csrf');
    if (unsafe && this.sendCsrfHeader && csrf) test.set('X-CSRF-Token', csrf);
    return test;
  }

  async get(path: string): Promise<Response> {
    return this.absorb(await this.decorate(request(this.app.getHttpServer()).get(`/api/v1${path}`), false));
  }

  async post(path: string, body?: object): Promise<Response> {
    const test = this.decorate(request(this.app.getHttpServer()).post(`/api/v1${path}`), true);
    return this.absorb(await (body ? test.send(body) : test));
  }

  async delete(path: string, headers: Record<string, string> = {}): Promise<Response> {
    return this.send('DELETE', path, undefined, headers);
  }

  async patch(path: string, body?: object, headers: Record<string, string> = {}): Promise<Response> {
    return this.send('PATCH', path, body, headers);
  }

  /** Requisição genérica (método, corpo e cabeçalhos extras, ex.: `If-Match`). */
  async send(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    body?: object,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const agent = request(this.app.getHttpServer());
    const url = `/api/v1${path}`;
    const base =
      method === 'GET'
        ? agent.get(url)
        : method === 'POST'
          ? agent.post(url)
          : method === 'PATCH'
            ? agent.patch(url)
            : method === 'PUT'
              ? agent.put(url)
              : agent.delete(url);
    const test = this.decorate(base, method !== 'GET');
    for (const [k, v] of Object.entries(headers)) test.set(k, v);
    return this.absorb(await (body ? test.send(body) : test));
  }

  /** Busca um token CSRF (como o app faz ao abrir). */
  async primeCsrf(): Promise<this> {
    await this.get('/auth/csrf');
    return this;
  }
}
