import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../../common/security/security.module';
import { redisReady } from '../../common/security/redis-ready';

const PREFIX = 'crm:pub:';

/**
 * Cache das leituras públicas (API §4; S4-05). Fail-open: com o Redis fora, a leitura vai ao banco,
 * porque a página pública não pode cair junto com o cache. A invalidação é por slug e de melhor esforço:
 * roda antes do commit da escrita, então uma leitura concorrente pode regravar o valor antigo; o TTL curto
 * (segundos) limita essa janela.
 */
@Injectable()
export class PublicCache {
  private readonly log = new Logger(PublicCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async getOrLoad<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    const full = PREFIX + key;
    try {
      await redisReady(this.redis);
      const hit = await this.redis.get(full);
      if (hit !== null) return JSON.parse(hit) as T;
    } catch (error) {
      this.log.warn({ err: String(error) }, 'cache público indisponível na leitura');
      return load();
    }
    const value = await load();
    try {
      await this.redis.set(full, JSON.stringify(value), 'EX', ttlSeconds);
    } catch (error) {
      this.log.warn({ err: String(error) }, 'cache público indisponível na escrita');
    }
    return value;
  }

  /** Apaga as leituras públicas do evento (página e disponibilidade). */
  async bustEvent(slug: string): Promise<void> {
    try {
      await redisReady(this.redis);
      await this.redis.del(
        `${PREFIX}event:${slug}`,
        `${PREFIX}availability:${slug}`,
        `${PREFIX}form:${slug}`,
      );
    } catch (error) {
      this.log.warn({ err: String(error) }, 'cache público indisponível na invalidação');
    }
  }
}

@Global()
@Module({ providers: [PublicCache], exports: [PublicCache] })
export class PublicCacheModule {}
