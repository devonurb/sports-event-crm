import { z } from 'zod';
import { CURRENCIES } from '@crm/shared-types';

/**
 * Tipos básicos dos contratos da API (API §2.1). Todo schema de requisição usa `z.strictObject`
 * para recusar campos desconhecidos em vez de ignorá-los.
 */
export const uuidSchema = z.uuid();

/** Data civil, sem horário (data de nascimento, data de referência de idade). */
export const civilDateSchema = z.iso.date();

/** Data e hora com fuso obrigatório. */
export const dateTimeSchema = z.iso.datetime({ offset: true });

export const moneySchema = z.strictObject({
  amount: z.int().refine(Number.isSafeInteger, 'valor fora do intervalo seguro'),
  currency: z.enum(CURRENCIES),
});

/** Pontos-base: 1000 = 10%. */
export const bpsSchema = z.int().min(0).max(10_000);

export const paginationQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(512).optional(),
});

/** `X-Request-Id` aceito do cliente (API §2.7). */
export const requestIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);

/** Envelope de sucesso `{ data, meta }` (API §2.2), para documentar respostas no OpenAPI. */
export function envelopeSchema<T extends z.ZodType>(data: T) {
  return z.strictObject({
    data,
    meta: z.strictObject({
      requestId: z.string(),
      nextCursor: z.string().nullable().optional(),
      total: z.int().optional(),
    }),
  });
}
