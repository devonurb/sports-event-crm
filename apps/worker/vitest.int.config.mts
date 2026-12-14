import { defineConfig } from 'vitest/config';

// Integração da outbox com PostgreSQL real. Reaproveita o global-setup da API: cria um banco temporário,
// aplica as migrações e apaga só esse banco no fim. Exige DATABASE_URL, APP_DATABASE_URL, WORKER_DATABASE_URL
// e REDIS_URL (ver apps/api/vitest.int.config.mts).
export default defineConfig({
  test: {
    include: ['test/**/*.int.test.ts'],
    environment: 'node',
    globalSetup: ['../api/test/int/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
