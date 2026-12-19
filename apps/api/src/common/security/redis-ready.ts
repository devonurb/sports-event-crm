import type { Redis } from 'ioredis';

/**
 * Conecta o Redis sob demanda (`lazyConnect`), tolerando chamadas simultâneas. Com `enableOfflineQueue: false`,
 * um comando antes da conexão falha na hora; por isso todo uso passa por aqui.
 */
export async function redisReady(redis: Redis): Promise<void> {
  if (redis.status === 'ready') return;
  if (redis.status === 'wait') {
    try {
      await redis.connect();
      return;
    } catch (error) {
      if (!/already connect/i.test(String(error))) throw error;
    }
  }
  if (redis.status === 'connecting' || redis.status === 'connect') {
    await new Promise<void>((resolve, reject) => {
      const onReady = () => {
        redis.off('error', onError);
        resolve();
      };
      const onError = (err: Error) => {
        redis.off('ready', onReady);
        reject(err);
      };
      redis.once('ready', onReady);
      redis.once('error', onError);
    });
  }
}
