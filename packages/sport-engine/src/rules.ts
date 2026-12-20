import { z } from 'zod';

/**
 * Linguagem de regras (SPORTS-ENGINE §5): JSON declarativo com operadores fechados. Sem `eval`, sem expressões em
 * texto. O mesmo esquema valida no navegador (montar e filtrar) e na API (decidir).
 */

export const RULE_LIMITS = { maxDepth: 6, maxNodes: 50, maxListItems: 200 } as const;

/** Fatos de cadastro e derivados; campos personalizados entram como `field.<chave>`. */
export const BASE_FACTS = ['age', 'ageGroupStart', 'sportSex', 'nationality', 'isPcd'] as const;
export type BaseFact = (typeof BASE_FACTS)[number];
export const FIELD_FACT_PREFIX = 'field.';
export const FIELD_KEY_PATTERN = /^[a-z][a-zA-Z0-9_]{0,39}$/;

export type FactKey = BaseFact | `field.${string}`;

export const factKeySchema = z
  .string()
  .refine(
    (v) =>
      (BASE_FACTS as readonly string[]).includes(v) ||
      (v.startsWith(FIELD_FACT_PREFIX) && FIELD_KEY_PATTERN.test(v.slice(FIELD_FACT_PREFIX.length))),
    { error: 'Campo desconhecido para regras' },
  ) as unknown as z.ZodType<FactKey>;

export type Scalar = string | number | boolean;
const scalarSchema = z.union([z.string().max(100), z.number().finite(), z.boolean()]);

export type Leaf<F extends string = FactKey> =
  | { fact: F; op: 'eq' | 'neq'; value: Scalar }
  | { fact: F; op: 'in' | 'nin'; value: Scalar[] }
  | { fact: F; op: 'gte' | 'gt' | 'lte' | 'lt'; value: number }
  | { fact: F; op: 'between'; value: [number, number] }
  | { fact: F; op: 'exists' };

/** Fato do agregado da equipe, para folhas simples em `TeamRule`. */
export type TeamFact = 'memberCount';

export type Rule = { all: Rule[] } | { any: Rule[] } | { not: Rule } | Leaf;

export type TeamRule =
  | { all: TeamRule[] }
  | { any: TeamRule[] }
  | { not: TeamRule }
  | Leaf<TeamFact> // sobre o agregado da equipe
  | { count: Rule; op: 'gte' | 'lte' | 'eq'; value: number }
  | { sum: FactKey; op: 'gte' | 'lte'; value: number }
  | { sum: FactKey; op: 'between'; value: [number, number] }
  | { distinct: FactKey; op: 'eq' | 'lte'; value: number };

const numberSchema = z.number().finite();
const rangeSchema = z
  .tuple([numberSchema, numberSchema])
  .refine(([a, b]) => a <= b, { error: 'O início da faixa deve ser menor ou igual ao fim' });

const leafSchemas = (fact: z.ZodType<string>) => [
  z.strictObject({ fact, op: z.enum(['eq', 'neq']), value: scalarSchema }),
  z.strictObject({
    fact,
    op: z.enum(['in', 'nin']),
    value: z.array(scalarSchema).min(1).max(RULE_LIMITS.maxListItems),
  }),
  z.strictObject({ fact, op: z.enum(['gte', 'gt', 'lte', 'lt']), value: numberSchema }),
  z.strictObject({ fact, op: z.literal('between'), value: rangeSchema }),
  z.strictObject({ fact, op: z.literal('exists') }),
];

const baseRuleSchema: z.ZodType<Rule> = z.lazy(() =>
  z.union([
    z.strictObject({ all: z.array(baseRuleSchema).min(1) }),
    z.strictObject({ any: z.array(baseRuleSchema).min(1) }),
    z.strictObject({ not: baseRuleSchema }),
    ...leafSchemas(factKeySchema),
  ]),
) as z.ZodType<Rule>;

/** Fato do agregado da equipe, para folhas simples em `TeamRule`. */
const teamFactSchema = z.literal('memberCount');

const baseTeamRuleSchema: z.ZodType<TeamRule> = z.lazy(() =>
  z.union([
    z.strictObject({ all: z.array(baseTeamRuleSchema).min(1) }),
    z.strictObject({ any: z.array(baseTeamRuleSchema).min(1) }),
    z.strictObject({ not: baseTeamRuleSchema }),
    z.strictObject({ count: baseRuleSchema, op: z.enum(['gte', 'lte', 'eq']), value: z.int().min(0) }),
    z.strictObject({ sum: factKeySchema, op: z.enum(['gte', 'lte']), value: numberSchema }),
    z.strictObject({ sum: factKeySchema, op: z.literal('between'), value: rangeSchema }),
    z.strictObject({ distinct: factKeySchema, op: z.enum(['eq', 'lte']), value: z.int().min(0) }),
    ...leafSchemas(teamFactSchema),
  ]),
) as z.ZodType<TeamRule>;

type AnyRule = Rule | TeamRule;

/** Profundidade e número de nós (§5.1). Folha conta 1 nó; `count` conta também a regra interna. */
export function ruleSize(rule: AnyRule, depth = 1): { depth: number; nodes: number } {
  const children: AnyRule[] =
    'all' in rule
      ? rule.all
      : 'any' in rule
        ? rule.any
        : 'not' in rule
          ? [rule.not]
          : 'count' in rule
            ? [rule.count]
            : [];
  let maxDepth = depth;
  let nodes = 1;
  for (const child of children) {
    const size = ruleSize(child, depth + 1);
    maxDepth = Math.max(maxDepth, size.depth);
    nodes += size.nodes;
  }
  return { depth: maxDepth, nodes };
}

const withLimits = <T extends AnyRule>(schema: z.ZodType<T>) =>
  schema.superRefine((rule, ctx) => {
    const size = ruleSize(rule);
    if (size.depth > RULE_LIMITS.maxDepth) {
      ctx.addIssue({ code: 'custom', message: `A regra pode ter no máximo ${RULE_LIMITS.maxDepth} níveis` });
    }
    if (size.nodes > RULE_LIMITS.maxNodes) {
      ctx.addIssue({
        code: 'custom',
        message: `A regra pode ter no máximo ${RULE_LIMITS.maxNodes} condições`,
      });
    }
  });

export const ruleSchema = withLimits(baseRuleSchema);
export const teamRuleSchema = withLimits(baseTeamRuleSchema);

/** Todos os fatos lidos por uma regra (folhas, `count`, `sum`, `distinct`). */
export function factsUsed(rule: AnyRule, into: Set<string> = new Set()): Set<string> {
  if ('all' in rule) rule.all.forEach((r) => factsUsed(r, into));
  else if ('any' in rule) rule.any.forEach((r) => factsUsed(r, into));
  else if ('not' in rule) factsUsed(rule.not, into);
  else if ('count' in rule) factsUsed(rule.count, into);
  else if ('sum' in rule) into.add(rule.sum);
  else if ('distinct' in rule) into.add(rule.distinct);
  else if (rule.fact !== 'memberCount') into.add(rule.fact);
  return into;
}

/** A regra usa construções de equipe (`count`, `sum`, `distinct` ou `memberCount`)? */
export function isTeamOnly(rule: AnyRule): boolean {
  if ('all' in rule) return rule.all.some(isTeamOnly);
  if ('any' in rule) return rule.any.some(isTeamOnly);
  if ('not' in rule) return isTeamOnly(rule.not);
  if ('count' in rule || 'sum' in rule || 'distinct' in rule) return true;
  return rule.fact === 'memberCount';
}
