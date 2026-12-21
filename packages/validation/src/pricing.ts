import { z } from 'zod';
import { FIELD_KEY_PATTERN } from '@crm/sport-engine';
import { bpsSchema, dateTimeSchema, moneySchema, uuidSchema } from './primitives.js';

/**
 * Lotes, cupons, documentos, publicação e superfície pública (S4). Dinheiro sempre como `Money` em centavos; o preço
 * de um pedido nunca vem do cliente (PRD RF25).
 */

const priceSchema = moneySchema.refine((m) => m.amount >= 0 && m.amount <= 100_000_000, {
  error: 'Preço entre R$ 0,00 e R$ 1.000.000,00',
});

const period = (v: { startsAt?: string | null; endsAt?: string | null }, ctx: z.RefinementCtx) => {
  if (v.startsAt && v.endsAt && v.endsAt <= v.startsAt) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'O fim deve ser depois do início' });
  }
};

// Lotes (PRD RF24).

const batchFields = {
  name: z.string().trim().min(1, { error: 'Informe o nome' }).max(60),
  price: priceSchema,
  startsAt: dateTimeSchema.nullable().optional(),
  endsAt: dateTimeSchema.nullable().optional(),
  quantity: z.int().min(1).max(1_000_000).nullable().optional(),
  sortOrder: z.int().min(0).max(1000).optional(),
  active: z.boolean().optional(),
};

export const createBatchRequestSchema = z.strictObject(batchFields).superRefine(period);
export const updateBatchRequestSchema = z
  .strictObject(batchFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, { error: 'Nada para alterar' })
  .superRefine(period);

export const batchResponseSchema = z.object({
  id: uuidSchema,
  divisionId: uuidSchema,
  name: z.string(),
  price: moneySchema,
  startsAt: dateTimeSchema.nullable(),
  endsAt: dateTimeSchema.nullable(),
  quantity: z.int().nullable(),
  /** Números exatos: só no painel. */
  sold: z.int(),
  reserved: z.int(),
  sortOrder: z.int(),
  active: z.boolean(),
  /** É o lote vigente agora? */
  current: z.boolean(),
  version: z.int(),
});
export const batchListResponseSchema = z.array(batchResponseSchema);

// Cupons (PRD RF26).

export const couponCodeSchema = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9_-]{2,29}$/, { error: 'De 3 a 30 letras, números, - ou _' }));

const couponFields = {
  type: z.enum(['PERCENT', 'FIXED']),
  /** PERCENT: pontos-base (1000 = 10%); FIXED: centavos de desconto por inscrição. */
  value: z.int().min(1).max(100_000_000),
  maxUses: z.int().min(1).max(1_000_000).nullable().optional(),
  maxUsesPerPerson: z.int().min(1).max(100).nullable().optional(),
  minOrder: priceSchema.nullable().optional(),
  divisionIds: z.array(uuidSchema).max(100).optional(),
  startsAt: dateTimeSchema.nullable().optional(),
  endsAt: dateTimeSchema.nullable().optional(),
  active: z.boolean().optional(),
};

const percentCap = (v: { type?: 'PERCENT' | 'FIXED'; value?: number }, ctx: z.RefinementCtx) => {
  if (v.type === 'PERCENT' && v.value !== undefined && !bpsSchema.safeParse(v.value).success) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: 'Percentual até 100% (10000 pontos-base)' });
  }
};

export const createCouponRequestSchema = z
  .strictObject({ ...couponFields, code: couponCodeSchema })
  .superRefine(period)
  .superRefine(percentCap);

/** Código e tipo não mudam: pedidos já gravados apontam para eles. */
export const updateCouponRequestSchema = z
  .strictObject({
    value: couponFields.value.optional(),
    maxUses: couponFields.maxUses,
    maxUsesPerPerson: couponFields.maxUsesPerPerson,
    minOrder: couponFields.minOrder,
    divisionIds: couponFields.divisionIds,
    startsAt: couponFields.startsAt,
    endsAt: couponFields.endsAt,
    active: couponFields.active,
  })
  .refine((v) => Object.keys(v).length > 0, { error: 'Nada para alterar' })
  .superRefine(period);

export const couponResponseSchema = z.object({
  id: uuidSchema,
  code: z.string(),
  type: z.enum(['PERCENT', 'FIXED']),
  value: z.int(),
  maxUses: z.int().nullable(),
  maxUsesPerPerson: z.int().nullable(),
  usedCount: z.int(),
  minOrder: moneySchema.nullable(),
  divisionIds: z.array(uuidSchema),
  startsAt: dateTimeSchema.nullable(),
  endsAt: dateTimeSchema.nullable(),
  active: z.boolean(),
  version: z.int(),
});
export const couponListResponseSchema = z.array(couponResponseSchema);

// Documentos (PRD RF67).

export const documentKindSchema = z.enum([
  'REGULATION',
  'LIABILITY_WAIVER',
  'MINOR_AUTHORIZATION',
  'PRIVACY_POLICY',
  'OTHER',
]);

const bodySchema = z.string().trim().min(20, { error: 'O texto está curto demais' }).max(200_000);

export const createDocumentRequestSchema = z.strictObject({
  kind: documentKindSchema,
  title: z.string().trim().min(3).max(120),
  bodyMarkdown: bodySchema,
});
export const createDocumentVersionRequestSchema = z.strictObject({ bodyMarkdown: bodySchema });

export const documentVersionSummarySchema = z.object({
  id: uuidSchema,
  version: z.int(),
  contentHash: z.string(),
  publishedAt: dateTimeSchema,
});

export const documentResponseSchema = z.object({
  id: uuidSchema,
  kind: documentKindSchema,
  title: z.string(),
  currentVersion: documentVersionSummarySchema,
  versions: z.array(documentVersionSummarySchema),
});
export const documentListResponseSchema = z.array(documentResponseSchema);

export const documentVersionResponseSchema = documentVersionSummarySchema.extend({
  documentId: uuidSchema,
  kind: documentKindSchema,
  title: z.string(),
  bodyMarkdown: z.string(),
});

// Publicação (PRD RF14, §5.2.1).

export const registrationSituationSchema = z.enum(['NOT_OPEN', 'OPEN', 'SOLD_OUT', 'PAUSED', 'CLOSED']);

export const publicationCheckResponseSchema = z.object({
  ready: z.boolean(),
  missing: z.array(z.object({ code: z.string(), message: z.string() })),
});

// Superfície pública (API §4).

export const availabilityBandSchema = z.enum(['AVAILABLE', 'FEW_LEFT', 'SOLD_OUT', 'UNAVAILABLE']);

export const publicEventResponseSchema = z.object({
  id: uuidSchema,
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  sport: z.object({ slug: z.string(), name: z.string() }),
  status: z.enum(['PUBLISHED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
  timezone: z.string(),
  startsAt: dateTimeSchema,
  endsAt: dateTimeSchema.nullable(),
  venue: z.object({
    name: z.string(),
    address: z.string().optional(),
    city: z.string(),
    state: z.string(),
    country: z.string(),
  }),
  registrationOpensAt: dateTimeSchema,
  registrationClosesAt: dateTimeSchema,
  situation: registrationSituationSchema,
  /** Valores aceitos para o sexo esportivo, para o "em quais categorias eu caibo?". */
  sportSexValues: z.array(z.string()),
  organization: z.object({ name: z.string() }),
  divisions: z.array(
    z.object({
      id: uuidSchema,
      name: z.string(),
      entryType: z.enum(['INDIVIDUAL', 'TEAM']),
      availability: availabilityBandSchema,
      /** Lote vigente; `null` quando não há lote valendo agora. */
      batch: z
        .object({
          name: z.string(),
          price: moneySchema,
          serviceFee: moneySchema,
          endsAt: dateTimeSchema.nullable(),
        })
        .nullable(),
      entryCategories: z.array(z.object({ id: uuidSchema, name: z.string() })),
    }),
  ),
  documents: z.array(z.object({ kind: documentKindSchema, title: z.string(), versionId: uuidSchema })),
});

export const publicAvailabilityResponseSchema = z.object({
  situation: registrationSituationSchema,
  divisions: z.array(z.object({ id: uuidSchema, availability: availabilityBandSchema })),
});

export const publicFormResponseSchema = z.array(
  z.object({
    divisionId: uuidSchema,
    fields: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        type: z.string(),
        options: z.array(z.string()).nullable(),
        required: z.boolean(),
        dataClass: z.enum(['COMMON', 'SENSITIVE', 'HEALTH']),
        purpose: z.string(),
      }),
    ),
  }),
);

const scalar = z.union([z.string().max(100), z.number().finite(), z.boolean()]);

export const publicEligibilityRequestSchema = z.strictObject({
  birthDate: z.iso.date(),
  sportSex: z.string().max(20),
  nationality: z.string().max(60).optional(),
  isPcd: z.boolean().optional(),
  fields: z.record(z.string().regex(FIELD_KEY_PATTERN), scalar).optional(),
});

const reasonSchema = z.object({ code: z.string(), fact: z.string().optional(), message: z.string() });

export const publicEligibilityResponseSchema = z.array(
  z.object({
    id: uuidSchema,
    name: z.string(),
    eligible: z.boolean(),
    available: availabilityBandSchema,
    reasons: z.array(reasonSchema),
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

export const quoteRequestSchema = z.strictObject({
  items: z
    .array(z.strictObject({ divisionId: uuidSchema, categoryId: uuidSchema.nullable().optional() }))
    .min(1)
    .max(20),
  couponCode: couponCodeSchema.optional(),
});

export const quoteResponseSchema = z.object({
  items: z.array(
    z.object({
      divisionId: uuidSchema,
      categoryId: uuidSchema.nullable(),
      batchName: z.string(),
      unitPrice: moneySchema,
      discount: moneySchema,
      serviceFee: moneySchema,
      total: moneySchema,
    }),
  ),
  subtotal: moneySchema,
  discount: moneySchema,
  serviceFee: moneySchema,
  total: moneySchema,
  coupon: z.object({ code: z.string(), applied: z.boolean() }).nullable(),
});

export type CreateBatchRequest = z.output<typeof createBatchRequestSchema>;
export type UpdateBatchRequest = z.output<typeof updateBatchRequestSchema>;
export type BatchResponse = z.infer<typeof batchResponseSchema>;
export type CreateCouponRequest = z.output<typeof createCouponRequestSchema>;
export type UpdateCouponRequest = z.output<typeof updateCouponRequestSchema>;
export type CouponResponse = z.infer<typeof couponResponseSchema>;
export type CreateDocumentRequest = z.output<typeof createDocumentRequestSchema>;
export type CreateDocumentVersionRequest = z.output<typeof createDocumentVersionRequestSchema>;
export type DocumentResponse = z.infer<typeof documentResponseSchema>;
export type DocumentVersionResponse = z.infer<typeof documentVersionResponseSchema>;
export type RegistrationSituation = z.infer<typeof registrationSituationSchema>;
export type PublicationCheckResponse = z.infer<typeof publicationCheckResponseSchema>;
export type PublicEventResponse = z.infer<typeof publicEventResponseSchema>;
export type PublicAvailabilityResponse = z.infer<typeof publicAvailabilityResponseSchema>;
export type PublicFormResponse = z.infer<typeof publicFormResponseSchema>;
export type PublicEligibilityRequest = z.output<typeof publicEligibilityRequestSchema>;
export type PublicEligibilityResponse = z.infer<typeof publicEligibilityResponseSchema>;
export type QuoteRequest = z.output<typeof quoteRequestSchema>;
export type QuoteResponse = z.infer<typeof quoteResponseSchema>;
