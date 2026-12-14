import { describe, expect, it } from 'vitest';
import {
  civilDateSchema,
  dateTimeSchema,
  moneySchema,
  paginationQuerySchema,
  requestIdSchema,
} from './primitives.js';

describe('primitivas de contrato', () => {
  it('dinheiro: inteiro em centavos, moeda conhecida, sem campos extras', () => {
    expect(moneySchema.parse({ amount: 9000, currency: 'BRL' })).toEqual({ amount: 9000, currency: 'BRL' });
    expect(moneySchema.safeParse({ amount: 90.5, currency: 'BRL' }).success).toBe(false);
    expect(moneySchema.safeParse({ amount: 9000, currency: 'USD' }).success).toBe(false);
    expect(moneySchema.safeParse({ amount: 9000, currency: 'BRL', fee: 1 }).success).toBe(false);
  });

  it('data civil não aceita horário; data e hora exige fuso', () => {
    expect(civilDateSchema.safeParse('1984-03-02').success).toBe(true);
    expect(civilDateSchema.safeParse('1984-03-02T00:00:00Z').success).toBe(false);
    expect(dateTimeSchema.safeParse('2027-05-16T07:00:00-03:00').success).toBe(true);
    expect(dateTimeSchema.safeParse('2027-05-16T07:00:00').success).toBe(false);
  });

  it('paginação: padrão 50, máximo 200, recusa filtro desconhecido', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(paginationQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ sort: 'x' }).success).toBe(false);
  });

  it('request id: só caracteres seguros, até 64', () => {
    expect(requestIdSchema.safeParse('req_01JF-abc.1').success).toBe(true);
    expect(requestIdSchema.safeParse('a'.repeat(65)).success).toBe(false);
    expect(requestIdSchema.safeParse('x\nInjected: 1').success).toBe(false);
  });
});
