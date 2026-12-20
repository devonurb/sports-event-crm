import { brDate } from './age.js';
import type { Facts } from './facts.js';
import type { Leaf, Rule, Scalar, TeamRule } from './rules.js';

/** Por que uma condição falhou. `message` é texto para a pessoa; a interface decide pelo `code`. */
export interface Reason {
  code: 'MISSING_FACT' | 'NOT_SATISFIED' | 'NEGATION' | 'TEAM_RULE';
  fact?: string;
  message: string;
}

export interface Evaluation {
  ok: boolean;
  reasons: Reason[];
}

export interface EvaluationContext {
  /** Rótulos dos fatos (`field.belt` → "Faixa"). Os de cadastro têm rótulo padrão. */
  labels?: Readonly<Record<string, string>>;
  /** Rótulos dos valores por fato (`sportSex` → { M: 'Masculino' }). */
  valueLabels?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Data de referência da idade (AAAA-MM-DD), para a mensagem: "Idade em 31/12/2027…". */
  ageReferenceDate?: string;
}

const DEFAULT_LABELS: Record<string, string> = {
  age: 'Idade',
  ageGroupStart: 'Faixa etária',
  sportSex: 'Sexo esportivo',
  nationality: 'Nacionalidade',
  isPcd: 'Pessoa com deficiência',
  memberCount: 'Número de membros',
};

export const DEFAULT_VALUE_LABELS: Record<string, Record<string, string>> = {
  sportSex: { M: 'Masculino', F: 'Feminino' },
};

const numberFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });

export function labelOf(fact: string, ctx: EvaluationContext = {}): string {
  if (fact === 'age' && ctx.ageReferenceDate) return `Idade em ${brDate(ctx.ageReferenceDate)}`;
  return ctx.labels?.[fact] ?? DEFAULT_LABELS[fact] ?? fact.replace(/^field\./, '');
}

export function valueText(fact: string, value: Scalar, ctx: EvaluationContext = {}): string {
  if (typeof value === 'boolean') return value ? 'sim' : 'não';
  if (typeof value === 'number') return numberFormat.format(value);
  return ctx.valueLabels?.[fact]?.[value] ?? DEFAULT_VALUE_LABELS[fact]?.[value] ?? value;
}

const list = (fact: string, values: Scalar[], ctx: EvaluationContext) =>
  values.map((v) => valueText(fact, v, ctx)).join(', ');

/** Texto da condição, sem o valor informado ("Idade em 31/12/2027 deve estar entre 30 e 34"). */
export function describeLeaf(leaf: Leaf<string>, ctx: EvaluationContext = {}): string {
  const label = labelOf(leaf.fact, ctx);
  const v = (x: Scalar) => valueText(leaf.fact, x, ctx);
  switch (leaf.op) {
    case 'eq':
      return `${label} deve ser ${v(leaf.value)}`;
    case 'neq':
      return `${label} não pode ser ${v(leaf.value)}`;
    case 'in':
      return leaf.value.length === 1
        ? `${label} deve ser ${v(leaf.value[0]!)}`
        : `${label} deve ser um de: ${list(leaf.fact, leaf.value, ctx)}`;
    case 'nin':
      return `${label} não pode ser: ${list(leaf.fact, leaf.value, ctx)}`;
    case 'gte':
      return `${label} deve ser no mínimo ${v(leaf.value)}`;
    case 'gt':
      return `${label} deve ser maior que ${v(leaf.value)}`;
    case 'lte':
      return `${label} deve ser no máximo ${v(leaf.value)}`;
    case 'lt':
      return `${label} deve ser menor que ${v(leaf.value)}`;
    case 'between':
      return `${label} deve estar entre ${v(leaf.value[0])} e ${v(leaf.value[1])}`;
    case 'exists':
      return `Informe ${label.toLowerCase()}`;
  }
}

function compareLeaf(leaf: Leaf<string>, actual: Scalar): boolean {
  switch (leaf.op) {
    case 'eq':
      return actual === leaf.value;
    case 'neq':
      return actual !== leaf.value;
    case 'in':
      return leaf.value.includes(actual);
    case 'nin':
      return !leaf.value.includes(actual);
    case 'exists':
      return true;
    default: {
      // Operadores numéricos: valor não numérico nunca satisfaz.
      if (typeof actual !== 'number') return false;
      if (leaf.op === 'gte') return actual >= leaf.value;
      if (leaf.op === 'gt') return actual > leaf.value;
      if (leaf.op === 'lte') return actual <= leaf.value;
      if (leaf.op === 'lt') return actual < leaf.value;
      const [min, max] = leaf.value as [number, number];
      return actual >= min && actual <= max;
    }
  }
}

function evaluateLeaf(leaf: Leaf<string>, facts: Facts, ctx: EvaluationContext): Evaluation {
  const actual = facts[leaf.fact];
  if (actual === undefined) {
    // Fato ausente nunca satisfaz, nem em `neq`/`nin` (§5.2).
    return {
      ok: false,
      reasons: [
        {
          code: 'MISSING_FACT',
          fact: leaf.fact,
          message: `Informe ${labelOf(leaf.fact, ctx).toLowerCase()}`,
        },
      ],
    };
  }
  if (compareLeaf(leaf, actual)) return { ok: true, reasons: [] };
  const informed =
    leaf.fact === 'age'
      ? `sua idade: ${valueText('age', actual)}`
      : `informado: ${valueText(leaf.fact, actual, ctx)}`;
  return {
    ok: false,
    reasons: [
      { code: 'NOT_SATISFIED', fact: leaf.fact, message: `${describeLeaf(leaf, ctx)} (${informed})` },
    ],
  };
}

/** Descrição curta de uma regra qualquer, para a negação e para listas. */
export function describeRule(rule: Rule | TeamRule, ctx: EvaluationContext = {}): string {
  if ('all' in rule) return rule.all.map((r) => describeRule(r, ctx)).join(' e ');
  if ('any' in rule) return `(${rule.any.map((r) => describeRule(r, ctx)).join(' ou ')})`;
  if ('not' in rule) return `não: ${describeRule(rule.not, ctx)}`;
  if ('count' in rule) {
    const op = rule.op === 'gte' ? 'ao menos' : rule.op === 'lte' ? 'no máximo' : 'exatamente';
    return `${op} ${rule.value} membro(s) com: ${describeRule(rule.count, ctx)}`;
  }
  if ('sum' in rule) {
    const label = `Soma de ${labelOf(rule.sum, ctx).toLowerCase()}`;
    if (rule.op === 'between')
      return `${label} entre ${numberFormat.format(rule.value[0])} e ${numberFormat.format(rule.value[1])}`;
    return `${label} ${rule.op === 'gte' ? 'no mínimo' : 'no máximo'} ${numberFormat.format(rule.value as number)}`;
  }
  if ('distinct' in rule) {
    const label = labelOf(rule.distinct, ctx).toLowerCase();
    return rule.op === 'eq'
      ? `exatamente ${rule.value} valor(es) diferente(s) de ${label}`
      : `no máximo ${rule.value} valor(es) diferente(s) de ${label}`;
  }
  return describeLeaf(rule, ctx);
}

/**
 * Avalia a regra com os fatos (§5.2). Função pura; a mesma no navegador e na API, que é a única autoridade.
 * `reasons` traz cada condição que falhou; em `any`, as de todas as alternativas.
 */
export function evaluate(rule: Rule, facts: Facts, ctx: EvaluationContext = {}): Evaluation {
  if ('all' in rule) {
    const results = rule.all.map((r) => evaluate(r, facts, ctx));
    return { ok: results.every((r) => r.ok), reasons: results.flatMap((r) => r.reasons) };
  }
  if ('any' in rule) {
    const results = rule.any.map((r) => evaluate(r, facts, ctx));
    return results.some((r) => r.ok)
      ? { ok: true, reasons: [] }
      : { ok: false, reasons: results.flatMap((r) => r.reasons) };
  }
  if ('not' in rule) {
    const inner = evaluate(rule.not, facts, ctx);
    // Se a interna falhou por fato ausente, a negação também falha: ausência nunca torna elegível.
    const missing = inner.reasons.filter((r) => r.code === 'MISSING_FACT');
    if (missing.length > 0) return { ok: false, reasons: missing };
    return inner.ok
      ? { ok: false, reasons: [{ code: 'NEGATION', message: `Não pode: ${describeRule(rule.not, ctx)}` }] }
      : { ok: true, reasons: [] };
  }
  return evaluateLeaf(rule, facts, ctx);
}

/**
 * Avalia uma regra de equipe sobre os membros (§8). Membro sem o fato não conta em `count`; em `sum` e `distinct`,
 * a falta de um fato faz a regra falhar (nunca passa por omissão).
 */
export function evaluateTeam(
  rule: TeamRule,
  members: readonly Facts[],
  ctx: EvaluationContext = {},
): Evaluation {
  if ('all' in rule) {
    const results = rule.all.map((r) => evaluateTeam(r, members, ctx));
    return { ok: results.every((r) => r.ok), reasons: results.flatMap((r) => r.reasons) };
  }
  if ('any' in rule) {
    const results = rule.any.map((r) => evaluateTeam(r, members, ctx));
    return results.some((r) => r.ok)
      ? { ok: true, reasons: [] }
      : { ok: false, reasons: results.flatMap((r) => r.reasons) };
  }
  if ('not' in rule) {
    const inner = evaluateTeam(rule.not, members, ctx);
    const missing = inner.reasons.filter((r) => r.code === 'MISSING_FACT');
    if (missing.length > 0) return { ok: false, reasons: missing };
    return inner.ok
      ? { ok: false, reasons: [{ code: 'NEGATION', message: `Não pode: ${describeRule(rule.not, ctx)}` }] }
      : { ok: true, reasons: [] };
  }
  const fail = (message: string): Evaluation => ({ ok: false, reasons: [{ code: 'TEAM_RULE', message }] });
  if ('count' in rule) {
    const n = members.filter((m) => evaluate(rule.count, m, ctx).ok).length;
    const ok = rule.op === 'gte' ? n >= rule.value : rule.op === 'lte' ? n <= rule.value : n === rule.value;
    return ok
      ? { ok: true, reasons: [] }
      : fail(`A equipe precisa ter ${describeRule(rule, ctx)} (tem ${n})`);
  }
  if ('sum' in rule || 'distinct' in rule) {
    const fact = 'sum' in rule ? rule.sum : rule.distinct;
    const values = members.map((m) => m[fact]);
    const missingCount = values.filter((v) => v === undefined).length;
    if (missingCount > 0) {
      return {
        ok: false,
        reasons: [
          {
            code: 'MISSING_FACT',
            fact,
            message: `${missingCount} membro(s) sem ${labelOf(fact, ctx).toLowerCase()} informado(a)`,
          },
        ],
      };
    }
    if ('sum' in rule) {
      if (values.some((v) => typeof v !== 'number'))
        return fail(`${labelOf(fact, ctx)} precisa ser numérico para somar`);
      const total = (values as number[]).reduce((a, b) => a + b, 0);
      const ok =
        rule.op === 'between'
          ? total >= rule.value[0] && total <= rule.value[1]
          : rule.op === 'gte'
            ? total >= rule.value
            : total <= rule.value;
      return ok
        ? { ok: true, reasons: [] }
        : fail(`${describeRule(rule, ctx)} (soma atual: ${numberFormat.format(total)})`);
    }
    const distinct = new Set(values).size;
    const ok = rule.op === 'eq' ? distinct === rule.value : distinct <= rule.value;
    return ok
      ? { ok: true, reasons: [] }
      : fail(`A equipe precisa ter ${describeRule(rule, ctx)} (tem ${distinct})`);
  }
  // Folha sobre o agregado da equipe.
  return evaluateLeaf(rule, { memberCount: members.length }, ctx);
}
