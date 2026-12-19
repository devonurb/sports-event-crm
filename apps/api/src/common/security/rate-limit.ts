import { redisReady } from './redis-ready';
import type { Redis } from 'ioredis';
import { ApiError } from '../errors/api-error';

export const RATE_LIMIT_STORE = Symbol('RATE_LIMIT_STORE');

export interface WindowState {
  count: number;
  /** Segundos até a janela recomeçar. */
  resetSeconds: number;
}

/** Contadores de janela fixa. Chaves já chegam sem dado pessoal (e-mail vira hash antes). */
export interface RateLimitStore {
  hit(key: string, windowSeconds: number): Promise<WindowState>;
  peek(key: string): Promise<WindowState>;
  clear(...keys: string[]): Promise<void>;
  /** Marca uma chave por um tempo (bloqueio). */
  setFlag(key: string, seconds: number): Promise<void>;
}

const PREFIX = 'crm:rl:';

export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly redis: Redis) {}

  private ready(): Promise<void> {
    return redisReady(this.redis);
  }

  async hit(key: string, windowSeconds: number): Promise<WindowState> {
    await this.ready();
    const result = await this.redis
      .multi()
      .incr(PREFIX + key)
      .expire(PREFIX + key, windowSeconds, 'NX')
      .ttl(PREFIX + key)
      .exec();
    if (!result) throw new Error('transação Redis abortada');
    for (const [err] of result) if (err) throw err;
    return { count: Number(result[0]![1]), resetSeconds: Math.max(Number(result[2]![1]), 1) };
  }

  async peek(key: string): Promise<WindowState> {
    await this.ready();
    const [count, ttl] = await Promise.all([this.redis.get(PREFIX + key), this.redis.ttl(PREFIX + key)]);
    return { count: Number(count ?? 0), resetSeconds: Math.max(ttl, 0) };
  }

  async clear(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.ready();
    await this.redis.del(...keys.map((k) => PREFIX + k));
  }

  async setFlag(key: string, seconds: number): Promise<void> {
    await this.ready();
    await this.redis.set(PREFIX + key, '1', 'EX', seconds);
  }
}

/** Implementação em memória, para testes unitários. */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly entries = new Map<string, { count: number; expiresAt: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  private live(key: string) {
    const entry = this.entries.get(key);
    if (entry && entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  async hit(key: string, windowSeconds: number): Promise<WindowState> {
    const entry = this.live(key) ?? { count: 0, expiresAt: this.now() + windowSeconds * 1000 };
    entry.count += 1;
    this.entries.set(key, entry);
    return { count: entry.count, resetSeconds: Math.ceil((entry.expiresAt - this.now()) / 1000) };
  }

  async peek(key: string): Promise<WindowState> {
    const entry = this.live(key);
    return entry
      ? { count: entry.count, resetSeconds: Math.ceil((entry.expiresAt - this.now()) / 1000) }
      : { count: 0, resetSeconds: 0 };
  }

  async clear(...keys: string[]): Promise<void> {
    for (const key of keys) this.entries.delete(key);
  }

  async setFlag(key: string, seconds: number): Promise<void> {
    this.entries.set(key, { count: 1, expiresAt: this.now() + seconds * 1000 });
  }
}

/** Erro 429 com o tempo de espera; o filtro de erros transforma em `Retry-After`. */
export class RateLimitedError extends ApiError {
  constructor(readonly retryAfterSeconds: number) {
    super('RATE_LIMITED', 'Muitas tentativas. Aguarde antes de tentar de novo.');
  }
}

/**
 * Conta uma tentativa e recusa acima do limite. Se o Redis falhar, recusa com 503 (fail-closed):
 * sem contador não há proteção contra força bruta (ADR-0017).
 */
export async function enforceLimit(
  store: RateLimitStore,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  let state: WindowState;
  try {
    state = await store.hit(key, windowSeconds);
  } catch {
    throw new ApiError('SERVICE_UNAVAILABLE', 'Serviço temporariamente indisponível. Tente em instantes.');
  }
  if (state.count > limit) throw new RateLimitedError(state.resetSeconds);
}

/** Executa uma operação do store convertendo falha de infraestrutura em 503. */
export async function storeOp<T>(op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch {
    throw new ApiError('SERVICE_UNAVAILABLE', 'Serviço temporariamente indisponível. Tente em instantes.');
  }
}
