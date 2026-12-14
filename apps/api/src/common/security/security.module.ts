import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { parseKeyring, type Keyring } from '@crm/crypto';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../../config/env';
import { RATE_LIMIT_STORE, RedisRateLimitStore } from './rate-limit';

export const KEYRING = Symbol('KEYRING');
export const REDIS = Symbol('REDIS');

@Injectable()
class RedisCloser implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}
  async onApplicationShutdown(): Promise<void> {
    if (this.redis.status !== 'end') this.redis.disconnect();
  }
}

/** Chaveiro da plataforma, Redis e limites de requisição. */
@Global()
@Module({
  providers: [
    { provide: KEYRING, inject: [ENV], useFactory: (env: Env): Keyring => parseKeyring(env.ENCRYPTION_KEYS) },
    {
      provide: REDIS,
      inject: [ENV],
      useFactory: (env: Env) =>
        new Redis(env.REDIS_URL, {
          lazyConnect: true,
          // Sem fila offline: com o Redis fora, o comando falha na hora e o login responde 503 (fail-closed).
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
          connectTimeout: 2_000,
        }),
    },
    {
      provide: RATE_LIMIT_STORE,
      inject: [REDIS],
      useFactory: (redis: Redis) => new RedisRateLimitStore(redis),
    },
    RedisCloser,
  ],
  exports: [KEYRING, REDIS, RATE_LIMIT_STORE],
})
export class SecurityModule {}
