import { evaluate, labelOf, valueText, type EvaluationContext } from './evaluate.js';
import type { Facts } from './facts.js';
import {
  BASE_FACTS,
  factsUsed,
  isTeamOnly,
  type Leaf,
  type Rule,
  type Scalar,
  type TeamRule,
} from './rules.js';

/**
 * Verificações ao salvar a estrutura de uma divisão (SPORTS-ENGINE §5.3). As de bloqueio impedem salvar; os avisos
 * aparecem no painel de verificação.
 */

export type FieldType =
  'TEXT' | 'NUMBER' | 'DECIMAL' | 'DATE' | 'SELECT' | 'MULTI_SELECT' | 'BOOLEAN' | 'FILE';
export type DataClass = 'COMMON' | 'SENSITIVE' | 'HEALTH';

export interface FieldInfo {
  key: string;
  label: string;
  type: FieldType;
  dataClass: DataClass;
  usableInRules: boolean;
  options?: readonly string[] | null;
}

export interface CategoryInput {
  /** Identificador estável para a interface (id ou índice). */
  ref: string;
  name: string;
  kind: 'ENTRY' | 'CLASSIFICATION';
  group?: string | null;
  eligibility?: Rule | TeamRule | null;
  capacity?: number | null;
}

export interface DivisionInput {
  name: string;
  entryType: 'INDIVIDUAL' | 'TEAM';
  eligibility?: Rule | null;
  /** Equipe: regra de cada membro e do conjunto (§8). */
  memberRule?: Rule | null;
  teamRule?: TeamRule | null;
  capacity?: number | null;
  categories: readonly CategoryInput[];
  fields: readonly FieldInfo[];
  /** Valores de sexo esportivo do evento (padrão M e F). */
  sportSexValues?: readonly string[];
}

export type IssueCode =
  | 'FIELD_UNKNOWN'
  | 'FIELD_NOT_USABLE'
  | 'HEALTH_FIELD'
  | 'FIELD_TYPE_NOT_USABLE'
  | 'FACT_TYPE_MISMATCH'
  | 'TEAM_RULE_NOT_ALLOWED'
  | 'CLASSIFICATION_WITHOUT_GROUP'
  | 'OVERLAP'
  | 'GAP'
  | 'UNREACHABLE'
  | 'DIVISION_UNREACHABLE'
  | 'CAPACITY_EXCEEDED'
  | 'SAMPLE_LIMITED';

export interface StructureIssue {
  severity: 'BLOCK' | 'WARN';
  code: IssueCode;
  message: string;
  /** Categorias envolvidas (`ref`). */
  categories?: string[];
  /** Perfil de exemplo que mostra o problema. */
  example?: Facts;
}

export interface StructureReport {
  issues: StructureIssue[];
  blocking: boolean;
}

type FactKind = 'number' | 'integer' | 'enum' | 'boolean' | 'text';
interface FactDomain {
  kind: FactKind;
  values?: readonly Scalar[];
}

const USABLE_TYPES: Partial<Record<FieldType, FactKind>> = {
  NUMBER: 'number',
  DECIMAL: 'number',
  SELECT: 'enum',
  BOOLEAN: 'boolean',
  TEXT: 'text',
};

const NUMERIC_OPS = new Set(['gte', 'gt', 'lte', 'lt', 'between']);
const EPSILON = 1e-6;
const MAX_SAMPLES = 50_000;

function leaves(rule: Rule | TeamRule, out: Leaf<string>[] = []): Leaf<string>[] {
  if ('all' in rule) rule.all.forEach((r) => leaves(r, out));
  else if ('any' in rule) rule.any.forEach((r) => leaves(r, out));
  else if ('not' in rule) leaves(rule.not, out);
  else if ('count' in rule) leaves(rule.count, out);
  else if (!('sum' in rule) && !('distinct' in rule)) out.push(rule);
  return out;
}

export function evaluationContext(
  fields: readonly FieldInfo[],
  extra: EvaluationContext = {},
): EvaluationContext {
  return {
    ...extra,
    labels: { ...Object.fromEntries(fields.map((f) => [`field.${f.key}`, f.label])), ...extra.labels },
  };
}

/** Exemplo legível: "Idade 35, Sexo esportivo Masculino". */
export function describeFacts(facts: Facts, ctx: EvaluationContext = {}): string {
  return Object.entries(facts)
    .filter(([k, v]) => v !== undefined && k !== 'ageGroupStart')
    .map(([k, v]) => `${labelOf(k, { ...ctx, ageReferenceDate: undefined })} ${valueText(k, v!, ctx)}`)
    .join(', ');
}

export function verifyDivision(input: DivisionInput): StructureReport {
  const issues: StructureIssue[] = [];
  const fields = new Map(input.fields.map((f) => [f.key, f]));
  const ctx = evaluationContext(input.fields);
  const sexes = input.sportSexValues?.length ? input.sportSexValues : ['M', 'F'];

  // 1. Referências e tipos (bloqueiam).
  const kindOf = (fact: string): FactKind | null => {
    if (fact === 'age' || fact === 'ageGroupStart') return 'integer';
    if (fact === 'sportSex') return 'enum';
    if (fact === 'isPcd') return 'boolean';
    if (fact === 'nationality') return 'text';
    const field = fields.get(fact.slice('field.'.length));
    return field ? (USABLE_TYPES[field.type] ?? null) : null;
  };
  const checkRefs = (rule: Rule | TeamRule | null | undefined, where: string, refs?: string[]) => {
    if (!rule) return;
    for (const fact of factsUsed(rule)) {
      if ((BASE_FACTS as readonly string[]).includes(fact)) continue;
      const key = fact.slice('field.'.length);
      const field = fields.get(key);
      const add = (code: IssueCode, message: string) =>
        issues.push({ severity: 'BLOCK', code, message: `${where}: ${message}`, categories: refs });
      if (!field) add('FIELD_UNKNOWN', `o campo "${key}" não existe neste evento`);
      else if (field.dataClass === 'HEALTH')
        add('HEALTH_FIELD', `"${field.label}" é dado de saúde e não pode ser usado em regras`);
      else if (!field.usableInRules)
        add('FIELD_NOT_USABLE', `"${field.label}" não está marcado como utilizável em regras`);
      else if (!USABLE_TYPES[field.type])
        add('FIELD_TYPE_NOT_USABLE', `campos do tipo de "${field.label}" não entram em regras`);
    }
    for (const leaf of leaves(rule)) {
      const kind = leaf.fact === 'memberCount' ? 'integer' : kindOf(leaf.fact);
      if (kind && NUMERIC_OPS.has(leaf.op) && kind !== 'number' && kind !== 'integer') {
        issues.push({
          severity: 'BLOCK',
          code: 'FACT_TYPE_MISMATCH',
          message: `${where}: "${labelOf(leaf.fact, ctx)}" não é numérico e não aceita comparação de maior/menor`,
          categories: refs,
        });
      }
    }
  };
  checkRefs(input.eligibility, `Divisão ${input.name}`);
  checkRefs(input.memberRule, `Regra dos membros`);
  checkRefs(input.teamRule, `Regra da equipe`);
  for (const c of input.categories) {
    checkRefs(c.eligibility, `Categoria ${c.name}`, [c.ref]);
    if (c.kind === 'CLASSIFICATION' && !c.group) {
      issues.push({
        severity: 'BLOCK',
        code: 'CLASSIFICATION_WITHOUT_GROUP',
        message: `Categoria ${c.name}: categoria de classificação precisa de um grupo`,
        categories: [c.ref],
      });
    }
    if (c.eligibility && isTeamOnly(c.eligibility) && input.entryType !== 'TEAM') {
      issues.push({
        severity: 'BLOCK',
        code: 'TEAM_RULE_NOT_ALLOWED',
        message: `Categoria ${c.name}: regras de equipe só valem em divisões de equipe`,
        categories: [c.ref],
      });
    }
  }
  if (input.eligibility && isTeamOnly(input.eligibility)) {
    issues.push({
      severity: 'BLOCK',
      code: 'TEAM_RULE_NOT_ALLOWED',
      message: `Divisão ${input.name}: use a regra da equipe para condições sobre o conjunto`,
    });
  }

  // 4. Capacidade (aviso), independente da amostragem.
  const capacitySum = input.categories.reduce((s, c) => s + (c.capacity ?? 0), 0);
  if (input.capacity != null && capacitySum > input.capacity) {
    issues.push({
      severity: 'WARN',
      code: 'CAPACITY_EXCEEDED',
      message: `A soma das vagas das categorias (${capacitySum}) passa a vaga da divisão (${input.capacity})`,
    });
  }

  const blockingRefs = issues.some((i) => i.severity === 'BLOCK');
  if (blockingRefs) return { issues, blocking: true };

  // 2. Amostragem (§5.3): só para regras individuais; categorias de equipe dependem da composição.
  const personRule = input.entryType === 'TEAM' ? input.memberRule : input.eligibility;
  const personCategories = input.categories.filter(
    (c) =>
      !(c.eligibility && isTeamOnly(c.eligibility)) && !(input.entryType === 'TEAM' && c.kind === 'ENTRY'),
  );
  const used = new Set<string>();
  if (personRule) factsUsed(personRule, used);
  for (const c of personCategories) if (c.eligibility) factsUsed(c.eligibility, used);

  const constants = new Map<string, Scalar[]>();
  const collect = (rule: Rule | TeamRule | null | undefined) => {
    if (!rule) return;
    for (const leaf of leaves(rule)) {
      if (leaf.op === 'exists') continue;
      const list = constants.get(leaf.fact) ?? [];
      if (Array.isArray(leaf.value)) list.push(...leaf.value);
      else list.push(leaf.value);
      constants.set(leaf.fact, list);
    }
  };
  collect(personRule);
  personCategories.forEach((c) => collect(c.eligibility));

  const domains: [string, Scalar[]][] = [];
  for (const fact of used) {
    const kind = kindOf(fact);
    const consts = constants.get(fact) ?? [];
    const domain: FactDomain = { kind: kind ?? 'text' };
    let values: Scalar[];
    if (fact === 'age') {
      values = range(0, Math.max(100, ...consts.filter(isNumber).map((v) => Math.ceil(v) + 1)));
    } else if (fact === 'ageGroupStart') {
      values = range(0, 20).map((i) => i * 5);
    } else if (domain.kind === 'number' || domain.kind === 'integer') {
      const nums = consts.filter(isNumber);
      const set = new Set<number>([0]);
      for (const n of nums) for (const d of [-EPSILON, 0, EPSILON]) set.add(round(n + d));
      values = [...set].sort((a, b) => a - b);
    } else if (domain.kind === 'boolean') {
      values = [true, false];
    } else if (fact === 'sportSex') {
      values = unique([...sexes, ...consts]);
    } else if (domain.kind === 'enum') {
      const field = fields.get(fact.slice('field.'.length));
      values = unique([...(field?.options ?? []), ...consts]);
    } else {
      values = unique([...consts, '\u0000outro']);
    }
    domains.push([fact, values]);
  }

  const total = domains.reduce((n, [, v]) => n * v.length, 1);
  const samples: Facts[] = total <= MAX_SAMPLES ? cartesian(domains) : randomSamples(domains, MAX_SAMPLES);
  if (total > MAX_SAMPLES) {
    issues.push({
      severity: 'WARN',
      code: 'SAMPLE_LIMITED',
      message:
        'A estrutura combina muitos campos; a verificação usou uma amostra e pode não achar todos os casos',
    });
  }

  const eligible = samples.filter((s) => !personRule || evaluate(personRule, s, ctx).ok);
  if (eligible.length === 0 && samples.length > 0) {
    issues.push({
      severity: 'WARN',
      code: 'DIVISION_UNREACHABLE',
      message: `Ninguém atende à regra da divisão ${input.name}`,
    });
    return { issues, blocking: false };
  }

  const reached = new Set<string>();
  const groups = new Map<string, CategoryInput[]>();
  for (const c of personCategories) {
    if (c.kind === 'CLASSIFICATION' && c.group) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  }
  const overlaps = new Map<string, Facts>();
  const gaps = new Map<string, Facts>();
  for (const s of eligible) {
    for (const c of personCategories) {
      if (!c.eligibility || evaluate(c.eligibility as Rule, s, ctx).ok) reached.add(c.ref);
    }
    for (const [group, cats] of groups) {
      const hits = cats.filter((c) => !c.eligibility || evaluate(c.eligibility as Rule, s, ctx).ok);
      if (hits.length === 0 && !gaps.has(group)) gaps.set(group, s);
      if (hits.length > 1) {
        const key = hits
          .slice(0, 2)
          .map((c) => c.ref)
          .join('|');
        if (!overlaps.has(key)) overlaps.set(key, s);
      }
    }
  }
  const nameOf = new Map(input.categories.map((c) => [c.ref, c.name]));
  for (const [key, example] of overlaps) {
    const refs = key.split('|');
    issues.push({
      severity: 'BLOCK',
      code: 'OVERLAP',
      message: `${refs.map((r) => nameOf.get(r)).join(' e ')} se sobrepõem (ex.: ${describeFacts(example, ctx)})`,
      categories: refs,
      example,
    });
  }
  for (const [group, example] of gaps) {
    issues.push({
      severity: 'WARN',
      code: 'GAP',
      message: `No grupo "${group}", há quem não caia em nenhuma categoria (ex.: ${describeFacts(example, ctx)})`,
      categories: groups.get(group)!.map((c) => c.ref),
      example,
    });
  }
  for (const c of personCategories) {
    if (!reached.has(c.ref)) {
      issues.push({
        severity: 'WARN',
        code: 'UNREACHABLE',
        message: `Ninguém que atende à divisão se encaixa em ${c.name}`,
        categories: [c.ref],
      });
    }
  }
  return { issues, blocking: issues.some((i) => i.severity === 'BLOCK') };
}

const isNumber = (v: Scalar): v is number => typeof v === 'number';
const unique = <T>(values: T[]) => [...new Set(values)];
const round = (n: number) => Math.round(n * 1e9) / 1e9;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

function cartesian(domains: [string, Scalar[]][]): Facts[] {
  let out: Record<string, Scalar>[] = [{}];
  for (const [fact, values] of domains) {
    const next: Record<string, Scalar>[] = [];
    for (const partial of out) for (const v of values) next.push({ ...partial, [fact]: v });
    out = next;
  }
  return out;
}

/** Amostra determinística (gerador congruencial), para a verificação dar o mesmo resultado a cada vez. */
function randomSamples(domains: [string, Scalar[]][], n: number): Facts[] {
  let seed = 0x2f6b_1d3a;
  const next = () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 2 ** 32;
  };
  return Array.from({ length: n }, () =>
    Object.fromEntries(domains.map(([fact, values]) => [fact, values[Math.floor(next() * values.length)]!])),
  );
}
