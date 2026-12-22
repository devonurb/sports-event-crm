import { clampToZero, money, percentOf, subtract, sum, add, zero, type Money } from '@crm/shared-types';

/**
 * Preço calculado no servidor (PRD RF24–RF26, §7.3–§7.4). Funções puras: quem chama carrega lotes, saldos e cupom.
 *
 * - Lote vigente: o primeiro ativo, pela ordem, dentro do período e com saldo.
 * - Preço do item = preço da categoria (se sobrescrever) ou do lote − desconto do cupom + taxa repassada.
 * - Desconto arredonda para baixo e taxa para cima, **por item**; o total é a soma dos itens. Nunca negativo.
 */

export interface BatchInput {
  id: string;
  name: string;
  priceCents: number;
  startsAt: Date | null;
  endsAt: Date | null;
  sortOrder: number;
  active: boolean;
  /** Vagas restantes do lote (`null` = sem limite de quantidade). */
  remaining: number | null;
}

export function currentBatch<T extends BatchInput>(batches: readonly T[], now: Date): T | null {
  const ordered = [...batches].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
  return (
    ordered.find(
      (b) =>
        b.active &&
        (b.startsAt === null || b.startsAt <= now) &&
        (b.endsAt === null || now < b.endsAt) &&
        (b.remaining === null || b.remaining > 0),
    ) ?? null
  );
}

export interface CouponInput {
  id: string;
  code: string;
  type: 'PERCENT' | 'FIXED';
  /** PERCENT: pontos-base (1000 = 10%); FIXED: centavos por item. */
  value: number;
  maxUses: number | null;
  usedCount: number;
  minOrderCents: number | null;
  divisionIds: readonly string[];
  startsAt: Date | null;
  endsAt: Date | null;
  active: boolean;
}

export type CouponProblem =
  'INACTIVE' | 'NOT_STARTED' | 'EXPIRED' | 'EXHAUSTED' | 'MIN_ORDER' | 'NOT_APPLICABLE' | 'PER_PERSON_LIMIT';

export const COUPON_MESSAGES: Record<CouponProblem, string> = {
  INACTIVE: 'Cupom inválido.',
  NOT_STARTED: 'Este cupom ainda não está valendo.',
  EXPIRED: 'Este cupom expirou.',
  EXHAUSTED: 'Este cupom já foi usado o máximo de vezes.',
  MIN_ORDER: 'O pedido não atinge o valor mínimo do cupom.',
  NOT_APPLICABLE: 'O cupom não vale para as divisões escolhidas.',
  PER_PERSON_LIMIT: 'Você já usou este cupom o máximo de vezes permitido.',
};

export interface FeePolicy {
  /** A organização repassa a taxa de serviço ao atleta? */
  passToBuyer: boolean;
  bps: number;
  fixedCents: number;
}

export interface PricedItemInput {
  divisionId: string;
  /** Preço de tabela já resolvido (categoria que sobrescreve ou lote vigente). */
  unitPrice: Money;
}

export interface PricedItem {
  divisionId: string;
  unitPrice: Money;
  discount: Money;
  serviceFee: Money;
  total: Money;
  couponApplied: boolean;
}

export interface Quote {
  items: PricedItem[];
  subtotal: Money;
  discount: Money;
  serviceFee: Money;
  total: Money;
  couponProblem: CouponProblem | null;
}

function couponProblem(c: CouponInput, items: readonly PricedItemInput[], now: Date): CouponProblem | null {
  if (!c.active) return 'INACTIVE';
  if (c.startsAt && now < c.startsAt) return 'NOT_STARTED';
  if (c.endsAt && now >= c.endsAt) return 'EXPIRED';
  if (c.maxUses !== null && c.usedCount >= c.maxUses) return 'EXHAUSTED';
  const applicable = items.filter((i) => appliesTo(c, i.divisionId));
  if (applicable.length === 0) return 'NOT_APPLICABLE';
  const subtotal = sum(items.map((i) => i.unitPrice));
  if (c.minOrderCents !== null && subtotal.amount < c.minOrderCents) return 'MIN_ORDER';
  return null;
}

const appliesTo = (c: CouponInput, divisionId: string) =>
  c.divisionIds.length === 0 || c.divisionIds.includes(divisionId);

function discountFor(c: CouponInput, price: Money): Money {
  const raw =
    c.type === 'PERCENT' ? percentOf(price, c.value, 'down') : money(Math.min(c.value, price.amount));
  return raw.amount > price.amount ? price : raw;
}

/** Item gratuito não paga taxa; a taxa incide sobre o valor já com desconto. */
function feeFor(policy: FeePolicy, net: Money): Money {
  if (!policy.passToBuyer || net.amount === 0) return zero();
  return add(percentOf(net, policy.bps, 'up'), money(policy.fixedCents));
}

export function quote(
  items: readonly PricedItemInput[],
  opts: { coupon: CouponInput | null; fee: FeePolicy; now: Date },
): Quote {
  const problem = opts.coupon ? couponProblem(opts.coupon, items, opts.now) : null;
  const coupon = opts.coupon && problem === null ? opts.coupon : null;
  const priced = items.map((i): PricedItem => {
    const applies = coupon !== null && appliesTo(coupon, i.divisionId);
    const discount = applies ? discountFor(coupon, i.unitPrice) : zero();
    const net = clampToZero(subtract(i.unitPrice, discount));
    const serviceFee = feeFor(opts.fee, net);
    return {
      divisionId: i.divisionId,
      unitPrice: i.unitPrice,
      discount,
      serviceFee,
      total: add(net, serviceFee),
      couponApplied: applies && discount.amount > 0,
    };
  });
  return {
    items: priced,
    subtotal: sum(priced.map((i) => i.unitPrice)),
    discount: sum(priced.map((i) => i.discount)),
    serviceFee: sum(priced.map((i) => i.serviceFee)),
    total: sum(priced.map((i) => i.total)),
    couponProblem: problem,
  };
}

export type RegistrationSituation = 'NOT_OPEN' | 'OPEN' | 'SOLD_OUT' | 'PAUSED' | 'CLOSED';

/** Situação das inscrições (PRD §5.2.1): calculada, nunca gravada. */
export function registrationSituation(
  event: {
    status: string;
    registrationOpensAt: Date;
    registrationClosesAt: Date;
    registrationPaused: boolean;
  },
  anyAvailable: boolean,
  now: Date,
): RegistrationSituation {
  if (event.status !== 'PUBLISHED' || now >= event.registrationClosesAt) return 'CLOSED';
  if (event.registrationPaused) return 'PAUSED';
  if (now < event.registrationOpensAt) return 'NOT_OPEN';
  return anyAvailable ? 'OPEN' : 'SOLD_OUT';
}

export type AvailabilityBand = 'AVAILABLE' | 'FEW_LEFT' | 'SOLD_OUT' | 'UNAVAILABLE';

/** Faixa de disponibilidade (API §4): nunca o número exato. `FEW_LEFT` abaixo de 10% da capacidade. */
export function availabilityBand(
  limits: readonly { capacity: number | null; used: number }[],
  hasBatch: boolean,
): AvailabilityBand {
  if (!hasBatch) return 'UNAVAILABLE';
  let band: AvailabilityBand = 'AVAILABLE';
  for (const l of limits) {
    if (l.capacity === null) continue;
    const remaining = l.capacity - l.used;
    if (remaining <= 0) return 'SOLD_OUT';
    if (remaining * 10 < l.capacity) band = 'FEW_LEFT';
  }
  return band;
}
