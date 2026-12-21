/**
 * Modelos de estrutura por modalidade (SPORTS-ENGINE §9). Modelos são pontos de partida copiados para o evento, nunca
 * regras impostas.
 */
import { sportTemplateSchema, type SportTemplate } from './schema.js';
import { FUTSAL_SUB17, JIU_JITSU_ADULT, ROAD_RUNNING_5K_10K, TRIATHLON } from './templates.js';

export * from './schema.js';

/** Catálogo de modalidades. Os ids são fixos: a migração grava as mesmas linhas em `sports`. */
export const SPORTS = [
  { id: '01940000-0000-7000-8000-000000000001', slug: 'road-running', name: 'Corrida de rua' },
  { id: '01940000-0000-7000-8000-000000000002', slug: 'jiu-jitsu', name: 'Jiu-jitsu' },
  { id: '01940000-0000-7000-8000-000000000003', slug: 'futsal', name: 'Futsal' },
  { id: '01940000-0000-7000-8000-000000000004', slug: 'triathlon', name: 'Triathlon' },
  { id: '01940000-0000-7000-8000-000000000005', slug: 'other', name: 'Outra modalidade' },
] as const;

export type SportSlug = (typeof SPORTS)[number]['slug'];

/** Modelos validados na carga: um modelo inválido quebra o build e os testes, nunca a criação de um evento. */
export const SPORT_TEMPLATES: readonly SportTemplate[] = [
  ROAD_RUNNING_5K_10K,
  JIU_JITSU_ADULT,
  FUTSAL_SUB17,
  TRIATHLON,
].map((t) => sportTemplateSchema.parse(t));

export function findTemplate(key: string): SportTemplate | undefined {
  return SPORT_TEMPLATES.find((t) => t.key === key);
}
