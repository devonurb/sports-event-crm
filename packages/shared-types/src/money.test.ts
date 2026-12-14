import { describe, expect, it } from 'vitest';
import {
  add,
  clampToZero,
  formatMoney,
  fromDbCents,
  money,
  multiply,
  percentOf,
  subtract,
  sum,
  toDbCents,
} from './money.js';

describe('money', () => {
  it('só aceita centavos inteiros', () => {
    expect(() => money(10.5)).toThrow(RangeError);
    expect(() => money(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
    expect(money(1050).amount).toBe(1050);
  });

  it('soma, subtrai e multiplica sem ponto flutuante', () => {
    expect(add(money(10), money(20)).amount).toBe(30);
    expect(subtract(money(10), money(30)).amount).toBe(-20);
    expect(multiply(money(3333), 3).amount).toBe(9999);
    expect(sum([money(1), money(2), money(3)]).amount).toBe(6);
  });

  it('nunca devolve preço negativo após clamp (PRD §7.4)', () => {
    expect(clampToZero(subtract(money(500), money(800))).amount).toBe(0);
  });

  // PRD §7.3: desconto para baixo, taxa para cima, por item.
  it.each([
    [10000, 1000, 'down', 1000], // 10% de R$ 100,00
    [9999, 1000, 'down', 999], // 999,9 → 999
    [9999, 1000, 'up', 1000], // 999,9 → 1000
    [9000, 800, 'up', 720], // taxa de 8% exata
    [1, 1, 'down', 0],
    [1, 1, 'up', 1],
    [0, 5000, 'up', 0],
  ] as const)('percentOf(%i, %i bps, %s) = %i', (amount, bps, rounding, expected) => {
    expect(percentOf(money(amount), bps, rounding).amount).toBe(expected);
  });

  it('percentual sem perda de precisão em valores grandes', () => {
    const big = money(Number.MAX_SAFE_INTEGER - 1);
    expect(() => percentOf(big, 10_000, 'down')).not.toThrow();
    expect(percentOf(big, 10_000, 'down').amount).toBe(Number.MAX_SAFE_INTEGER - 1);
  });

  it('recusa moedas misturadas e percentuais inválidos', () => {
    expect(() => percentOf(money(100), 1.5, 'down')).toThrow(RangeError);
    expect(() => percentOf(money(-100), 100, 'down')).toThrow(RangeError);
  });

  it('converte BIGINT do banco', () => {
    expect(fromDbCents(12345n).amount).toBe(12345);
    expect(toDbCents(money(12345))).toBe(12345n);
    expect(() => fromDbCents(2n ** 60n)).toThrow(RangeError);
  });

  it('formata em pt-BR', () => {
    expect(formatMoney(money(845000)).replace(/\s/g, ' ')).toBe('R$ 8.450,00');
  });
});
