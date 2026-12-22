import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isUuid, uuidv7 } from '@crm/shared-types';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { PrismaService } from '../../database/prisma.service';
import { ApiError } from '../errors/api-error';

const TTL_MS = 24 * 60 * 60_000;
/** Uma execução marcada como em andamento há mais que isto morreu no meio (processo caiu): outra pode assumir. */
const STALE_MS = 60_000;

export type IdempotencySurface = 'ORG' | 'PUBLIC' | 'ATHLETE' | 'PLATFORM';

export class IdempotencyInUseError extends ApiError {
  readonly retryAfterSeconds = 2;
  constructor() {
    super(
      'IDEMPOTENCY_KEY_IN_USE',
      'Esta requisição ainda está sendo processada. Tente de novo em instantes.',
    );
  }
}

/** Corpo canônico (chaves ordenadas) para comparar repetições. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as object)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}
const hashBody = (body: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(canonical(body ?? null)))
    .digest('hex');

export function idempotencyKeyOf(req: Request): string {
  const raw = req.headers['idempotency-key'];
  const key = Array.isArray(raw) ? raw[0] : raw;
  if (!key || !isUuid(key.trim().toLowerCase())) {
    throw new ApiError('VALIDATION_FAILED', 'Cabeçalho Idempotency-Key obrigatório (UUID).', [
      { path: 'Idempotency-Key', code: 'REQUIRED', message: 'Envie um UUID gerado pelo cliente.' },
    ]);
  }
  return key.trim().toLowerCase();
}

/**
 * Idempotência (API §2.5; S5-02). A primeira chamada grava a chave como `IN_PROGRESS`, executa e guarda a
 * resposta por 24 h; uma repetição com o mesmo corpo recebe a resposta original com `Idempotent-Replayed: true`.
 * A chave é por superfície e ator, então a chave de uma pessoa não devolve a resposta de outra. Se a execução
 * falhar, a chave é apagada: o cliente pode repetir com a mesma chave.
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(
    scope: { surface: IdempotencySurface; actorKey: string; key: string; body: unknown; res: Response },
    work: () => Promise<{ status: number; body: T }>,
  ): Promise<T> {
    const requestHash = hashBody(scope.body);
    const where = {
      surface_actorKey_key: { surface: scope.surface, actorKey: scope.actorKey, key: scope.key },
    };
    const id = await this.claim(scope, requestHash);
    if (typeof id !== 'string') {
      scope.res.status(id.status).setHeader('Idempotent-Replayed', 'true');
      return id.body as T;
    }
    try {
      const result = await work();
      await this.prisma.idempotencyKey.update({
        where,
        data: {
          status: 'COMPLETED',
          responseCode: result.status,
          responseBody: result.body as Prisma.InputJsonValue,
        },
      });
      scope.res.status(result.status);
      return result.body;
    } catch (err) {
      await this.prisma.idempotencyKey.deleteMany({ where: { id } }).catch(() => undefined);
      throw err;
    }
  }

  /** Reserva a chave; devolve o id da linha ou a resposta já guardada. */
  private async claim(
    scope: { surface: IdempotencySurface; actorKey: string; key: string },
    requestHash: string,
  ): Promise<string | { status: number; body: unknown }> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const id = uuidv7();
      const inserted = await this.prisma.$executeRaw`
        INSERT INTO idempotency_keys (id, surface, actor_key, key, request_hash, status, created_at, expires_at)
        VALUES (${id}::uuid, ${scope.surface}, ${scope.actorKey}, ${scope.key}, ${requestHash}, 'IN_PROGRESS',
                now(), now() + make_interval(secs => ${TTL_MS / 1000}))
        ON CONFLICT (surface, actor_key, key) DO NOTHING`;
      if (inserted === 1) return id;

      const row = await this.prisma.idempotencyKey.findUnique({
        where: {
          surface_actorKey_key: { surface: scope.surface, actorKey: scope.actorKey, key: scope.key },
        },
      });
      if (!row) continue; // apagada entre o INSERT e a leitura: tenta de novo
      const now = Date.now();
      if (row.expiresAt.getTime() <= now) {
        await this.prisma.idempotencyKey.deleteMany({
          where: { id: row.id, expiresAt: { lte: new Date() } },
        });
        continue;
      }
      if (row.requestHash !== requestHash) {
        throw new ApiError(
          'IDEMPOTENCY_KEY_REUSED',
          'Esta chave já foi usada com outro conteúdo. Gere uma nova chave para uma nova operação.',
        );
      }
      if (row.status === 'COMPLETED') return { status: row.responseCode ?? 200, body: row.responseBody };
      if (now - row.createdAt.getTime() < STALE_MS) throw new IdempotencyInUseError();
      // Execução abandonada: assume a chave se ninguém mais assumiu.
      const taken = await this.prisma.idempotencyKey.updateMany({
        where: { id: row.id, status: 'IN_PROGRESS', createdAt: { lt: new Date(now - STALE_MS) } },
        data: { createdAt: new Date() },
      });
      if (taken.count === 1) return row.id;
      throw new IdempotencyInUseError();
    }
    throw new IdempotencyInUseError();
  }
}
