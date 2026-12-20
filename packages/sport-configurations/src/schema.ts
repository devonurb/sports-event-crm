import { z } from 'zod';
import {
  FIELD_KEY_PATTERN,
  expandGenerator,
  generatorSchema,
  ruleSchema,
  teamRuleSchema,
  type Rule,
  type TeamRule,
} from '@crm/sport-engine';

/**
 * Formato dos modelos de estrutura (SPORTS-ENGINE §9). Aplicar um modelo copia a estrutura para o evento; depois
 * não há ligação com o modelo.
 */

export const fieldTypeSchema = z.enum([
  'TEXT',
  'NUMBER',
  'DECIMAL',
  'DATE',
  'SELECT',
  'MULTI_SELECT',
  'BOOLEAN',
  'FILE',
]);
export const dataClassSchema = z.enum(['COMMON', 'SENSITIVE', 'HEALTH']);

export const templateFieldSchema = z.strictObject({
  key: z.string().regex(FIELD_KEY_PATTERN),
  type: fieldTypeSchema,
  label: z.string().min(1).max(80),
  required: z.boolean().default(false),
  dataClass: dataClassSchema.default('COMMON'),
  /** Finalidade mostrada ao participante (LGPD). */
  purpose: z.string().min(1).max(200),
  usableInRules: z.boolean().default(false),
  options: z.array(z.string().min(1).max(60)).max(200).optional(),
});

export const templateCategorySchema = z.strictObject({
  kind: z.enum(['ENTRY', 'CLASSIFICATION']),
  group: z.string().min(1).max(40).optional(),
  name: z.string().min(1).max(80),
  eligibility: z.union([ruleSchema, teamRuleSchema]).optional(),
  capacity: z.int().min(1).optional(),
});

export const teamConfigSchema = z.strictObject({
  minMembers: z.int().min(1).max(100),
  maxMembers: z.int().min(1).max(100),
  memberRule: ruleSchema.optional(),
  teamRule: teamRuleSchema.optional(),
  staffRoles: z.array(z.string().min(1).max(40)).max(10).default([]),
});

export const templateDivisionSchema = z.strictObject({
  name: z.string().min(1).max(80),
  entryType: z.enum(['INDIVIDUAL', 'TEAM']).default('INDIVIDUAL'),
  ageReference: z.enum(['EVENT_DATE', 'YEAR_END', 'FIXED_DATE']).default('EVENT_DATE'),
  eligibility: ruleSchema.optional(),
  team: teamConfigSchema.optional(),
  categories: z.array(templateCategorySchema).default([]),
  generators: z.array(generatorSchema).default([]),
});

export const sportTemplateSchema = z.strictObject({
  sport: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
  key: z.string().regex(/^[a-z][a-z0-9-]{1,59}$/),
  version: z.int().min(1),
  name: z.string().min(1).max(80),
  description: z.string().max(400),
  formFields: z.array(templateFieldSchema).default([]),
  divisions: z.array(templateDivisionSchema).min(1),
});

export type SportTemplate = z.output<typeof sportTemplateSchema>;
export type SportTemplateInput = z.input<typeof sportTemplateSchema>;
export type TemplateField = z.output<typeof templateFieldSchema>;

export interface ExpandedCategory {
  kind: 'ENTRY' | 'CLASSIFICATION';
  group: string | null;
  name: string;
  eligibility: Rule | TeamRule | null;
  capacity: number | null;
}

export interface ExpandedDivision {
  name: string;
  entryType: 'INDIVIDUAL' | 'TEAM';
  ageReference: 'EVENT_DATE' | 'YEAR_END' | 'FIXED_DATE';
  eligibility: Rule | null;
  team: z.output<typeof teamConfigSchema> | null;
  categories: ExpandedCategory[];
}

/** Estrutura concreta do modelo: os geradores viram categorias, na ordem em que aparecem. */
export function expandTemplate(template: SportTemplate): {
  formFields: TemplateField[];
  divisions: ExpandedDivision[];
} {
  return {
    formFields: template.formFields,
    divisions: template.divisions.map((d) => ({
      name: d.name,
      entryType: d.entryType,
      ageReference: d.ageReference,
      eligibility: d.eligibility ?? null,
      team: d.team ?? null,
      categories: [
        ...d.categories.map((c) => ({
          kind: c.kind,
          group: c.group ?? null,
          name: c.name,
          eligibility: c.eligibility ?? null,
          capacity: c.capacity ?? null,
        })),
        ...d.generators.flatMap(expandGenerator).map((c) => ({ ...c, capacity: null })),
      ],
    })),
  };
}
