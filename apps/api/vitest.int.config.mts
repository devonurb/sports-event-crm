import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Testes de integração: exigem PostgreSQL com os papéis de infrastructure/docker/postgres/01-roles.sql.
// DATABASE_URL = migrator com CREATEDB; APP_DATABASE_URL = crm_app (sujeito à RLS). O global-setup cria e
// apaga um banco temporário próprio; nenhum banco existente é alterado.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/int/**/*.int.test.ts'],
    environment: 'node',
    globalSetup: ['test/int/global-setup.ts'],
    setupFiles: ['test/int/setup-env.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: { LOG_LEVEL: 'silent', NODE_ENV: 'test' },
  },
});
