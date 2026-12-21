import { money } from '@crm/shared-types';
import { describe, expect, it } from 'vitest';
import {
  availabilityBand,
  currentBatch,
  quote,
  registrationSituation,
  type BatchInput,
  type CouponInput,
  type FeePolicy,
} from './pricing';

const at = (iso: string) => new Date(iso);
const NOW = at('2027-02-01T12:00:00Z');

const batch = (over: Partial<BatchInput>): BatchInput => ({
  id: 'b',
  name: 'Lote',
  priceCents: 10000,
  startsAt: null,
  endsAt: null,
  sortOrder: 0,
  active: true,
  remaining: null,
  ...over,
});

describe('lote vigente (RF24)', () => {
  const promo = batch({
    id: 'promo',
    name: 'Promocional',
    priceCents: 8000,
    sortOrder: 0,
    remaining: 50,
    endsAt: at('2027-03-01T00:00:00Z'),
  });
  const first = batch({
    id: 'l1',
    name: '1º lote',
    priceCents: 10000,
    sortOrder: 1,
    endsAt: at('2027-04-01T00:00:00Z'),
  });
  const last = batch({ id: 'l2', name: '2º lote', priceCents: 12000, sortOrder: 2 });

  it.each([
    ['primeiro pela ordem', [last, first, promo], NOW, 'promo'],
    ['promocional esgotado → próximo', [{ ...promo, remaining: 0 }, first, last], NOW, 'l1'],
    ['fim do período é exclusivo', [promo, first, last], at('2027-03-01T00:00:00Z'), 'l1'],
    ['inativo é pulado', [{ ...promo, active: false }, first], NOW, 'l1'],
    ['antes do início não vale', [batch({ id: 'x', startsAt: at('2027-05-01T00:00:00Z') })], NOW, null],
    ['todos encerrados', [promo, first], at('2027-06-01T00:00:00Z'), null],
  ] as const)('%s', (_, batches, now, expected) => {
    expect(currentBatch(batches, now)?.id ?? null).toBe(expected);
  });
});

const coupon = (over: Partial<CouponInput>): CouponInput => ({
  id: 'c',
  code: 'AMIGOS10',
  type: 'PERCENT',
  value: 1000,
  maxUses: null,
  usedCount: 0,
  minOrderCents: null,
  divisionIds: [],
  startsAt: null,
  endsAt: null,
  active: true,
  ...over,
});

const noFee: FeePolicy = { passToBuyer: false, bps: 0, fixedCents: 0 };
const fee: FeePolicy = { passToBuyer: true, bps: 1000, fixedCents: 0 };
const items = (...prices: [string, number][]) =>
  prices.map(([divisionId, c]) => ({ divisionId, unitPrice: money(c) }));
const amounts = (q: ReturnType<typeof quote>) =>
  q.items.map((i) => [i.unitPrice.amount, i.discount.amount, i.serviceFee.amount, i.total.amount]);

describe('cotação: tabela de casos (RF25, RF26, PRD §7.3)', () => {
  it.each([
    // [caso, itens, cupom, taxa, [preço, desconto, taxa, total] por item, total]
    ['sem cupom nem taxa', items(['d1', 9990]), null, noFee, [[9990, 0, 0, 9990]], 9990],
    [
      '10% arredonda o desconto para baixo, por item',
      items(['d1', 9999], ['d1', 9999]),
      coupon({}),
      noFee,
      [
        [9999, 999, 0, 9000],
        [9999, 999, 0, 9000],
      ],
      18000,
    ],
    [
      '33,33% em 100: 33 por item, não 66,66 no total',
      items(['d1', 100], ['d1', 100]),
      coupon({ value: 3333 }),
      noFee,
      [
        [100, 33, 0, 67],
        [100, 33, 0, 67],
      ],
      134,
    ],
    [
      'taxa de 10% arredonda para cima sobre o valor com desconto',
      items(['d1', 9999]),
      coupon({}),
      fee,
      [[9999, 999, 900, 9900]],
      9900,
    ],
    ['taxa 10% de 1 centavo vira 1 centavo', items(['d1', 1]), null, fee, [[1, 0, 1, 2]], 2],
    [
      'valor fixo por item, limitado ao preço',
      items(['d1', 5000], ['d1', 1500]),
      coupon({ type: 'FIXED', value: 2000 }),
      noFee,
      [
        [5000, 2000, 0, 3000],
        [1500, 1500, 0, 0],
      ],
      3000,
    ],
    [
      'item gratuito não paga taxa',
      items(['d1', 2000]),
      coupon({ type: 'FIXED', value: 2000 }),
      fee,
      [[2000, 2000, 0, 0]],
      0,
    ],
    [
      '100% de desconto zera e não fica negativo',
      items(['d1', 4590]),
      coupon({ value: 10000 }),
      noFee,
      [[4590, 4590, 0, 0]],
      0,
    ],
    [
      'cupom só da divisão d2',
      items(['d1', 10000], ['d2', 10000]),
      coupon({ divisionIds: ['d2'] }),
      noFee,
      [
        [10000, 0, 0, 10000],
        [10000, 1000, 0, 9000],
      ],
      19000,
    ],
    [
      'taxa fixa somada à percentual',
      items(['d1', 10000]),
      null,
      { passToBuyer: true, bps: 500, fixedCents: 199 },
      [[10000, 0, 699, 10699]],
      10699,
    ],
  ] as const)('%s', (_, its, c, f, expected, total) => {
    const q = quote(its, { coupon: c, fee: f, now: NOW });
    expect(q.couponProblem).toBeNull();
    expect(amounts(q)).toEqual(expected);
    expect(q.total.amount).toBe(total);
    expect(q.total.amount).toBe(q.items.reduce((s, i) => s + i.total.amount, 0));
  });

  it.each([
    ['inativo', coupon({ active: false }), 'INACTIVE'],
    ['antes da validade', coupon({ startsAt: at('2027-03-01T00:00:00Z') }), 'NOT_STARTED'],
    ['depois da validade', coupon({ endsAt: NOW }), 'EXPIRED'],
    ['esgotado', coupon({ maxUses: 5, usedCount: 5 }), 'EXHAUSTED'],
    ['valor mínimo', coupon({ minOrderCents: 10001 }), 'MIN_ORDER'],
    ['outra divisão', coupon({ divisionIds: ['d9'] }), 'NOT_APPLICABLE'],
  ] as const)('cupom recusado: %s', (_, c, problem) => {
    const q = quote(items(['d1', 10000]), { coupon: c, fee: noFee, now: NOW });
    expect(q.couponProblem).toBe(problem);
    expect(q.discount.amount).toBe(0);
    expect(q.total.amount).toBe(10000);
  });
});

describe('situação e disponibilidade', () => {
  const event = {
    status: 'PUBLISHED',
    registrationOpensAt: at('2027-01-10T00:00:00Z'),
    registrationClosesAt: at('2027-05-10T00:00:00Z'),
    registrationPaused: false,
  };
  it.each([
    ['aberta', event, true, NOW, 'OPEN'],
    ['esgotada', event, false, NOW, 'SOLD_OUT'],
    ['pausada', { ...event, registrationPaused: true }, true, NOW, 'PAUSED'],
    ['antes de abrir', event, true, at('2027-01-01T00:00:00Z'), 'NOT_OPEN'],
    ['depois de fechar', event, true, at('2027-05-10T00:00:00Z'), 'CLOSED'],
    ['rascunho', { ...event, status: 'DRAFT' }, true, NOW, 'CLOSED'],
  ] as const)('%s', (_, e, available, now, expected) => {
    expect(registrationSituation(e, available, now)).toBe(expected);
  });

  it('faixas sem número exato: poucas vagas abaixo de 10%', () => {
    expect(availabilityBand([{ capacity: null, used: 999 }], true)).toBe('AVAILABLE');
    expect(availabilityBand([{ capacity: 100, used: 90 }], true)).toBe('AVAILABLE');
    expect(availabilityBand([{ capacity: 100, used: 91 }], true)).toBe('FEW_LEFT');
    expect(
      availabilityBand(
        [
          { capacity: 1000, used: 10 },
          { capacity: 100, used: 100 },
        ],
        true,
      ),
    ).toBe('SOLD_OUT');
    expect(availabilityBand([], false)).toBe('UNAVAILABLE');
  });
});
