import { z } from 'zod';
import {
  FIELD_KEY_PATTERN,
  ageBandsGeneratorSchema,
  ruleSchema,
  teamRuleSchema,
  type Rule,
  type TeamRule,
} from '@crm/sport-engine';
import { dateTimeSchema, moneySchema, uuidSchema } from './primitives.js';

/**
 * Eventos e estrutura esportiva (API §5.2; SPORTS-ENGINE). As regras chegam como JSON e são validadas pela gramática
 * do motor; no OpenAPI aparecem como objeto livre (a gramática é recursiva).
 */

/** Converte `unknown` em regra válida, repassando os erros da gramática com o caminho certo. */
function ruleField<T>(schema: z.ZodType<T>) {
  return z.unknown().transform((value, ctx): T => {
    const result = schema.safeParse(value);
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path as (string | number)[] });
      }
      return z.NEVER;
    }
    return result.data;
  });
}
export const ruleInputSchema = ruleField<Rule>(ruleSchema);
export const ruleOrTeamRuleInputSchema = ruleField<Rule | TeamRule>(z.union([ruleSchema, teamRuleSchema]));
export const teamRuleInputSchema = ruleField<TeamRule>(teamRuleSchema);

const civilDateSchema = z.iso.date();

export const eventSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]([a-z0-9-]{1,78}[a-z0-9])$/, { error: 'Use de 3 a 80 letras minúsculas, números e hífen' })
  .refine((v) => !v.includes('--'), { error: 'Não use dois hífens seguidos' });

export const timezoneSchema = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return tz.includes('/') || tz === 'UTC';
    } catch {
      return false;
    }
  },
  { error: 'Fuso horário inválido' },
);

export const venueSchema = z.strictObject({
  name: z.string().trim().min(2, { error: 'Informe o local' }).max(120),
  address: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2, { error: 'Informe a cidade' }).max(80),
  state: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, { error: 'Use a sigla do estado (ex.: SP)' }),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .default('BR'),
});

const sportSexValuesSchema = z.array(z.string().trim().min(1).max(20)).min(1).max(10);

const eventFields = {
  name: z.string().trim().min(3, { error: 'Informe o nome do evento' }).max(120),
  description: z.string().trim().max(5000).optional(),
  timezone: timezoneSchema.default('America/Sao_Paulo'),
  startsAt: dateTimeSchema,
  endsAt: dateTimeSchema.optional(),
  venue: venueSchema,
  registrationOpensAt: dateTimeSchema,
  registrationClosesAt: dateTimeSchema,
  capacity: z.int().min(1).max(1_000_000).optional(),
  sportSexValues: sportSexValuesSchema.default(['M', 'F']),
};

type Dates = {
  startsAt?: string;
  endsAt?: string | null;
  registrationOpensAt?: string;
  registrationClosesAt?: string;
};
const time = (v?: string | null) => (v ? Date.parse(v) : undefined);
function checkDates(v: Dates, ctx: z.RefinementCtx) {
  const [start, end, opens, closes] = [
    time(v.startsAt),
    time(v.endsAt),
    time(v.registrationOpensAt),
    time(v.registrationClosesAt),
  ];
  if (start !== undefined && end !== undefined && end < start) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'O término deve ser depois do início' });
  }
  if (opens !== undefined && closes !== undefined && closes <= opens) {
    ctx.addIssue({
      code: 'custom',
      path: ['registrationClosesAt'],
      message: 'O fim das inscrições deve ser depois da abertura',
    });
  }
  const last = end ?? start;
  if (closes !== undefined && last !== undefined && closes > last) {
    ctx.addIssue({
      code: 'custom',
      path: ['registrationClosesAt'],
      message: 'As inscrições devem fechar até o fim do evento',
    });
  }
}

export const createEventRequestSchema = z
  .strictObject({
    ...eventFields,
    slug: eventSlugSchema,
    sportSlug: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
    /** Modelo a aplicar (SPORTS-ENGINE §9); a estrutura é copiada para o evento. */
    templateKey: z.string().max(60).optional(),
  })
  .superRefine(checkDates);

export const updateEventRequestSchema = z
  .strictObject({
    name: eventFields.name.optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    timezone: timezoneSchema.optional(),
    startsAt: dateTimeSchema.optional(),
    endsAt: dateTimeSchema.nullable().optional(),
    venue: venueSchema.optional(),
    registrationOpensAt: dateTimeSchema.optional(),
    registrationClosesAt: dateTimeSchema.optional(),
    capacity: z.int().min(1).max(1_000_000).nullable().optional(),
    sportSexValues: sportSexValuesSchema.optional(),
    /** Cortesias que o evento pode emitir (PRD RF27). */
    courtesyLimit: z.int().min(0).max(100_000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { error: 'Nada para alterar' })
  .superRefine(checkDates);

export const eventStatusSchema = z.enum([
  'DRAFT',
  'PUBLISHED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'ARCHIVED',
]);

export const eventResponseSchema = z.object({
  id: uuidSchema,
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  sport: z.object({ slug: z.string(), name: z.string() }),
  status: eventStatusSchema,
  timezone: z.string(),
  startsAt: dateTimeSchema,
  endsAt: dateTimeSchema.nullable(),
  venue: venueSchema,
  registrationOpensAt: dateTimeSchema,
  registrationClosesAt: dateTimeSchema,
  capacity: z.int().nullable(),
  sportSexValues: z.array(z.string()),
  templateKey: z.string().nullable(),
  courtesyLimit: z.int().nullable(),
  registrationPaused: z.boolean(),
  publishedAt: dateTimeSchema.nullable(),
  /** Situação das inscrições agora (PRD §5.2.1), calculada. */
  situation: z.enum(['NOT_OPEN', 'OPEN', 'SOLD_OUT', 'PAUSED', 'CLOSED']),
  version: z.int(),
  createdAt: dateTimeSchema,
});
export const eventListResponseSchema = z.array(eventResponseSchema);

// Divisões e categorias.

export const ageReferenceSchema = z.enum(['EVENT_DATE', 'YEAR_END', 'FIXED_DATE']);

export const teamConfigInputSchema = z
  .strictObject({
    minMembers: z.int().min(1).max(100),
    maxMembers: z.int().min(1).max(100),
    memberRule: ruleInputSchema.optional(),
    teamRule: teamRuleInputSchema.optional(),
    staffRoles: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
    membersDeadline: dateTimeSchema.optional(),
  })
  .refine((t) => t.minMembers <= t.maxMembers, {
    error: 'O mínimo de membros passa o máximo',
    path: ['maxMembers'],
  });

const divisionFields = {
  name: z.string().trim().min(1, { error: 'Informe o nome' }).max(80),
  ageReference: ageReferenceSchema.default('EVENT_DATE'),
  ageReferenceDate: civilDateSchema.optional(),
  eligibility: ruleInputSchema.nullable().optional(),
  team: teamConfigInputSchema.nullable().optional(),
  capacity: z.int().min(1).max(1_000_000).nullable().optional(),
  sortOrder: z.int().min(0).max(10_000).optional(),
};

const divisionConsistent = (
  v: { entryType?: 'INDIVIDUAL' | 'TEAM'; team?: unknown; ageReference?: string; ageReferenceDate?: string },
  ctx: z.RefinementCtx,
) => {
  if (v.entryType === 'TEAM' && !v.team)
    ctx.addIssue({
      code: 'custom',
      path: ['team'],
      message: 'Divisão de equipe precisa da configuração da equipe',
    });
  if (v.entryType === 'INDIVIDUAL' && v.team)
    ctx.addIssue({
      code: 'custom',
      path: ['team'],
      message: 'Só divisões de equipe têm configuração de equipe',
    });
  if (v.ageReference === 'FIXED_DATE' && !v.ageReferenceDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['ageReferenceDate'],
      message: 'Informe a data de referência da idade',
    });
  }
};

export const createDivisionRequestSchema = z
  .strictObject({ ...divisionFields, entryType: z.enum(['INDIVIDUAL', 'TEAM']).default('INDIVIDUAL') })
  .superRefine(divisionConsistent);

/** `entryType` não muda depois de criada (mudaria o tipo de inscrição já vendida). */
export const updateDivisionRequestSchema = z
  .strictObject({
    name: divisionFields.name.optional(),
    ageReference: ageReferenceSchema.optional(),
    ageReferenceDate: civilDateSchema.nullable().optional(),
    eligibility: divisionFields.eligibility,
    team: divisionFields.team,
    capacity: divisionFields.capacity,
    sortOrder: divisionFields.sortOrder,
  })
  .refine((v) => Object.keys(v).length > 0, { error: 'Nada para alterar' });

const categoryFields = {
  name: z.string().trim().min(1, { error: 'Informe o nome' }).max(80),
  group: z.string().trim().min(1).max(40).nullable().optional(),
  eligibility: ruleOrTeamRuleInputSchema.nullable().optional(),
  capacity: z.int().min(1).max(1_000_000).nullable().optional(),
  /** Preço próprio da categoria de inscrição, no lugar do preço do lote (PRD §7.3). */
  priceOverride: moneySchema
    .refine((m) => m.amount >= 0 && m.amount <= 100_000_000, {
      error: 'Preço entre R$ 0,00 e R$ 1.000.000,00',
    })
    .nullable()
    .optional(),
  sortOrder: z.int().min(0).max(10_000).optional(),
};

export const createCategoryRequestSchema = z
  .strictObject({ ...categoryFields, kind: z.enum(['ENTRY', 'CLASSIFICATION']) })
  .refine((c) => c.kind !== 'CLASSIFICATION' || !!c.group, {
    error: 'Categoria de classificação precisa de um grupo',
    path: ['group'],
  })
  .refine((c) => c.kind !== 'ENTRY' || !c.group, {
    error: 'Grupo só vale para categorias de classificação',
    path: ['group'],
  })
  .refine((c) => c.kind === 'ENTRY' || !c.priceOverride, {
    error: 'Só categoria de inscrição tem preço próprio',
    path: ['priceOverride'],
  });

export const updateCategoryRequestSchema = z
  .strictObject(categoryFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, { error: 'Nada para alterar' });

export const generateCategoriesRequestSchema = z.strictObject({
  generator: ageBandsGeneratorSchema,
  /** `false`: só a prévia. `true`: grava as categorias. */
  commit: z.boolean().default(false),
});

const json = z.unknown();

export const categoryResponseSchema = z.object({
  id: uuidSchema,
  kind: z.enum(['ENTRY', 'CLASSIFICATION']),
  group: z.string().nullable(),
  name: z.string(),
  sortOrder: z.int(),
  version: z.int(),
  currentVersion: z.object({
    id: uuidSchema,
    version: z.int(),
    eligibility: json.nullable(),
    capacity: z.int().nullable(),
    priceOverride: moneySchema.nullable(),
  }),
});

export const divisionResponseSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  entryType: z.enum(['INDIVIDUAL', 'TEAM']),
  sortOrder: z.int(),
  capacity: z.int().nullable(),
  version: z.int(),
  currentVersion: z.object({
    id: uuidSchema,
    version: z.int(),
    ageReference: ageReferenceSchema,
    ageReferenceDate: civilDateSchema.nullable(),
    eligibility: json.nullable(),
    team: json.nullable(),
  }),
  categories: z.array(categoryResponseSchema),
});
export const divisionListResponseSchema = z.array(divisionResponseSchema);

export const generatedCategoriesResponseSchema = z.object({
  categories: z.array(
    z.object({ kind: z.literal('CLASSIFICATION'), group: z.string(), name: z.string(), eligibility: json }),
  ),
  committed: z.boolean(),
});

// Campos personalizados (PRD RF21).

export const formFieldTypeSchema = z.enum([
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

const fieldFields = {
  label: z.string().trim().min(1, { error: 'Informe o rótulo' }).max(80),
  required: z.boolean().default(false),
  dataClass: dataClassSchema.default('COMMON'),
  purpose: z.string().trim().min(3, { error: 'Diga para que o dado será usado' }).max(200),
  usableInRules: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(60)).min(1).max(200).optional(),
  sortOrder: z.int().min(0).max(10_000).optional(),
};

const fieldConsistent = (
  v: { type?: string; dataClass?: string; usableInRules?: boolean; options?: string[] | null },
  ctx: z.RefinementCtx,
) => {
  if (v.dataClass === 'HEALTH' && v.usableInRules) {
    ctx.addIssue({
      code: 'custom',
      path: ['usableInRules'],
      message: 'Dado de saúde não pode ser usado em regras',
    });
  }
  const needsOptions = v.type === 'SELECT' || v.type === 'MULTI_SELECT';
  if (v.type && needsOptions && !v.options?.length) {
    ctx.addIssue({ code: 'custom', path: ['options'], message: 'Informe as opções' });
  }
  if (v.type && !needsOptions && v.options?.length) {
    ctx.addIssue({ code: 'custom', path: ['options'], message: 'Só listas têm opções' });
  }
  if (v.usableInRules && v.type && ['DATE', 'MULTI_SELECT', 'FILE'].includes(v.type)) {
    ctx.addIssue({
      code: 'custom',
      path: ['usableInRules'],
      message: 'Este tipo de campo não entra em regras',
    });
  }
};

export const createFormFieldRequestSchema = z
  .strictObject({
    ...fieldFields,
    key: z
      .string()
      .regex(FIELD_KEY_PATTERN, { error: 'Use letras e números, começando por minúscula (ex.: weightKg)' }),
    type: formFieldTypeSchema,
    divisionId: uuidSchema.optional(),
  })
  .superRefine(fieldConsistent);

/** Chave e tipo não mudam: as regras e respostas já gravadas dependem deles. */
export const updateFormFieldRequestSchema = z
  .strictObject({
    label: fieldFields.label.optional(),
    required: z.boolean().optional(),
    dataClass: dataClassSchema.optional(),
    purpose: fieldFields.purpose.optional(),
    usableInRules: z.boolean().optional(),
    options: fieldFields.options,
    sortOrder: fieldFields.sortOrder,
  })
  .refine((v) => Object.keys(v).length > 0, { error: 'Nada para alterar' })
  .superRefine(fieldConsistent);

export const formFieldResponseSchema = z.object({
  id: uuidSchema,
  key: z.string(),
  label: z.string(),
  type: formFieldTypeSchema,
  options: z.array(z.string()).nullable(),
  required: z.boolean(),
  dataClass: dataClassSchema,
  purpose: z.string(),
  usableInRules: z.boolean(),
  divisionId: uuidSchema.nullable(),
  sortOrder: z.int(),
  version: z.int(),
});
export const formFieldListResponseSchema = z.array(formFieldResponseSchema);

// Verificação e "testar perfil".

export const structureIssueSchema = z.object({
  severity: z.enum(['BLOCK', 'WARN']),
  code: z.string(),
  message: z.string(),
  categories: z.array(z.string()).optional(),
});

export const structureCheckResponseSchema = z.object({
  blocking: z.boolean(),
  divisions: z.array(
    z.object({
      id: uuidSchema,
      name: z.string(),
      blocking: z.boolean(),
      issues: z.array(structureIssueSchema),
    }),
  ),
});

const scalar = z.union([z.string().max(100), z.number().finite(), z.boolean()]);

export const testProfileRequestSchema = z.strictObject({
  birthDate: civilDateSchema.optional(),
  sportSex: z.string().max(20).optional(),
  nationality: z.string().max(60).optional(),
  isPcd: z.boolean().optional(),
  fields: z.record(z.string().regex(FIELD_KEY_PATTERN), scalar).optional(),
});

const reasonSchema = z.object({ code: z.string(), fact: z.string().optional(), message: z.string() });

export const testProfileResponseSchema = z.array(
  z.object({
    id: uuidSchema,
    name: z.string(),
    eligible: z.boolean(),
    reasons: z.array(reasonSchema),
    referenceDate: civilDateSchema,
    categories: z.array(
      z.object({
        id: uuidSchema,
        name: z.string(),
        kind: z.enum(['ENTRY', 'CLASSIFICATION']),
        group: z.string().nullable(),
        eligible: z.boolean().nullable(),
        reasons: z.array(reasonSchema),
      }),
    ),
  }),
);

// Catálogo de modalidades e modelos.

export const sportCatalogResponseSchema = z.array(
  z.object({
    slug: z.string(),
    name: z.string(),
    templates: z.array(
      z.object({
        key: z.string(),
        version: z.int(),
        name: z.string(),
        description: z.string(),
        divisions: z.array(z.object({ name: z.string(), categories: z.int() })),
      }),
    ),
  }),
);

export type CreateEventRequest = z.output<typeof createEventRequestSchema>;
export type UpdateEventRequest = z.output<typeof updateEventRequestSchema>;
export type EventResponse = z.infer<typeof eventResponseSchema>;
export type CreateDivisionRequest = z.output<typeof createDivisionRequestSchema>;
export type UpdateDivisionRequest = z.output<typeof updateDivisionRequestSchema>;
export type DivisionResponse = z.infer<typeof divisionResponseSchema>;
export type CreateCategoryRequest = z.output<typeof createCategoryRequestSchema>;
export type UpdateCategoryRequest = z.output<typeof updateCategoryRequestSchema>;
export type CategoryResponse = z.infer<typeof categoryResponseSchema>;
export type GenerateCategoriesRequest = z.output<typeof generateCategoriesRequestSchema>;
export type CreateFormFieldRequest = z.output<typeof createFormFieldRequestSchema>;
export type UpdateFormFieldRequest = z.output<typeof updateFormFieldRequestSchema>;
export type FormFieldResponse = z.infer<typeof formFieldResponseSchema>;
export type StructureCheckResponse = z.infer<typeof structureCheckResponseSchema>;
export type TestProfileRequest = z.output<typeof testProfileRequestSchema>;
export type TestProfileResponse = z.infer<typeof testProfileResponseSchema>;
export type SportCatalogResponse = z.infer<typeof sportCatalogResponseSchema>;
