import pg from 'pg';

// O Prisma grava colunas `timestamp` (sem fuso) em UTC. O driver pg, por padrão, as lê no fuso local do processo;
// aqui são lidas como UTC e a sessão do banco também fica em UTC, para comparações e escritas baterem.
const TIMESTAMP_WITHOUT_TZ = 1114;
pg.types.setTypeParser(TIMESTAMP_WITHOUT_TZ, (value) => new Date(`${value.replace(' ', 'T')}Z`));

export function createPool(connectionString: string, max = 4): pg.Pool {
  return new pg.Pool({ connectionString, max, application_name: 'crm-worker', options: '-c TimeZone=UTC' });
}
