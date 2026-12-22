// Função única da Vercel (S5-11): toda rota /api/* cai aqui pela reescrita do vercel.json. Roda a API Nest e, depois
// de cada requisição que grava, os jobs do worker (e-mails da outbox e expiração de reservas), já que a Vercel não
// mantém processo contínuo. O cron chama /api/v1/internal/jobs com o CRON_SECRET.
import { timingSafeEqual } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import api from '../apps/api/dist-serverless/serverless.cjs';
import { runJobs } from '../apps/worker/dist/jobs.js';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function authorizedCron(req) {
  const secret = process.env.CRON_SECRET;
  const given = String(req.headers.authorization ?? '');
  const expected = `Bearer ${secret}`;
  return (
    Boolean(secret) &&
    given.length === expected.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(expected))
  );
}

export default async function handler(req, res) {
  const path = (req.url ?? '').split('?')[0];
  if (path === '/api/v1/internal/jobs') {
    if (!authorizedCron(req)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    await runJobs({ force: true });
    res.statusCode = 204;
    res.end();
    return;
  }
  if (MUTATING.has(req.method ?? '')) {
    waitUntil(
      new Promise((resolve) => res.once('finish', resolve)).then(() => runJobs()).catch(() => undefined),
    );
  }
  const app = await api.getHandler();
  app(req, res);
}
