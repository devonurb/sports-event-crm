import { z } from 'zod';
import type { Rule } from './rules.js';

/** Categoria concreta produzida por um gerador ou escrita no modelo. */
export interface GeneratedCategory {
  kind: 'CLASSIFICATION';
  group: string;
  name: string;
  eligibility: Rule;
}

export const ageBandsGeneratorSchema = z
  .strictObject({
    type: z.literal('ageBands'),
    group: z.string().min(1).max(40),
    from: z.int().min(0).max(120),
    to: z.int().min(0).max(120),
    step: z.int().min(1).max(50),
    sexes: z.array(z.string().min(1).max(20)).min(1).max(10),
    /** Faixa aberta "80+": a partir desta idade, sem limite superior. Deve ser `to + 1` para não haver buraco. */
    openEndedFrom: z.int().min(1).max(121).optional(),
    /** Prefixo do nome por sexo; padrão é o próprio valor ("M 30-34"). */
    sexLabels: z.record(z.string(), z.string().max(20)).optional(),
  })
  .refine((g) => g.from <= g.to, { error: 'A idade inicial deve ser menor ou igual à final', path: ['to'] })
  .refine((g) => g.openEndedFrom === undefined || g.openEndedFrom === g.to + 1, {
    error: 'A faixa aberta deve começar logo depois da última faixa',
    path: ['openEndedFrom'],
  });

export const generatorSchema = ageBandsGeneratorSchema;
export type AgeBandsGenerator = z.infer<typeof ageBandsGeneratorSchema>;
export type Generator = AgeBandsGenerator;

/**
 * Faixas etárias por sexo (SPORTS-ENGINE §9.1): `from..to` em passos de `step`, a última encurtada se preciso, e
 * opcionalmente uma faixa aberta. As faixas de cada sexo são contíguas e disjuntas por construção.
 */
export function expandAgeBands(g: AgeBandsGenerator): GeneratedCategory[] {
  const out: GeneratedCategory[] = [];
  for (const sex of g.sexes) {
    const prefix = g.sexLabels?.[sex] ?? sex;
    const sexRule: Rule = { fact: 'sportSex', op: 'eq', value: sex };
    for (let start = g.from; start <= g.to; start += g.step) {
      const end = Math.min(start + g.step - 1, g.to);
      out.push({
        kind: 'CLASSIFICATION',
        group: g.group,
        name: start === end ? `${prefix} ${start}` : `${prefix} ${start}-${end}`,
        eligibility: { all: [sexRule, { fact: 'age', op: 'between', value: [start, end] }] },
      });
    }
    if (g.openEndedFrom !== undefined) {
      out.push({
        kind: 'CLASSIFICATION',
        group: g.group,
        name: `${prefix} ${g.openEndedFrom}+`,
        eligibility: { all: [sexRule, { fact: 'age', op: 'gte', value: g.openEndedFrom }] },
      });
    }
  }
  return out;
}

export function expandGenerator(g: Generator): GeneratedCategory[] {
  return expandAgeBands(g);
}
