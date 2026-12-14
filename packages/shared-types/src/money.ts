/**
 * Dinheiro sempre em centavos inteiros (PRD §7.3, DATABASE §1.4). Nunca usar ponto flutuante para valores.
 * No banco a coluna é BIGINT; na API e no código o valor é `number` inteiro e seguro (até ~90 trilhões de reais).
 */
export const CURRENCIES = ['BRL'] as const;
export type Currency = (typeof CURRENCIES)[number];

export interface Money {
  readonly amount: number;
  readonly currency: Currency;
}

export type Rounding = 'down' | 'up';

function assertCents(amount: number): void {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError(`valor monetário deve ser inteiro em centavos: ${amount}`);
  }
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new TypeError(`moedas diferentes: ${a.currency} e ${b.currency}`);
}

export function money(amount: number, currency: Currency = 'BRL'): Money {
  assertCents(amount);
  return Object.freeze({ amount, currency });
}

export const zero = (currency: Currency = 'BRL'): Money => money(0, currency);

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount + b.amount, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount - b.amount, a.currency);
}

export function multiply(m: Money, quantity: number): Money {
  if (!Number.isSafeInteger(quantity)) throw new RangeError('quantidade deve ser inteira');
  return money(m.amount * quantity, m.currency);
}

export function sum(items: readonly Money[], currency: Currency = 'BRL'): Money {
  return items.reduce((acc, m) => add(acc, m), zero(currency));
}

/** Nunca negativo: usado no preço final (PRD §7.4). */
export function clampToZero(m: Money): Money {
  return m.amount < 0 ? money(0, m.currency) : m;
}

/**
 * Percentual em pontos-base (1000 = 10%) de um valor não negativo.
 * Regra do PRD §7.3: desconto arredonda para baixo, taxa arredonda para cima — sempre por item.
 * Usa BigInt no meio da conta para não perder precisão.
 */
export function percentOf(m: Money, bps: number, rounding: Rounding): Money {
  if (m.amount < 0) throw new RangeError('percentual de valor negativo não é suportado');
  if (!Number.isSafeInteger(bps) || bps < 0)
    throw new RangeError('pontos-base devem ser inteiros não negativos');
  const product = BigInt(m.amount) * BigInt(bps);
  const quotient = product / 10_000n;
  const result = rounding === 'up' && product % 10_000n !== 0n ? quotient + 1n : quotient;
  return money(Number(result), m.currency);
}

/** Conversão na fronteira com o banco (colunas BIGINT). */
export function fromDbCents(value: bigint, currency: Currency = 'BRL'): Money {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('valor do banco fora do intervalo seguro');
  }
  return money(Number(value), currency);
}

export function toDbCents(m: Money): bigint {
  return BigInt(m.amount);
}

export function formatMoney(m: Money, locale = 'pt-BR'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: m.currency }).format(m.amount / 100);
}
