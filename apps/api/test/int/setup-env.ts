import { inject } from 'vitest';

// Cada arquivo de teste de integração usa o banco temporário criado no global-setup.
process.env.DATABASE_URL = inject('databaseUrl');
process.env.APP_DATABASE_URL = inject('appDatabaseUrl');
