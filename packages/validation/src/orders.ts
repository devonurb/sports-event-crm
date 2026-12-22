import { z } from 'zod';
import { FIELD_KEY_PATTERN } from '@crm/sport-engine';
import { isValidCpf } from '@crm/shared-types';
import { emailSchema } from './auth.js';
import { phoneSchema } from './organizations.js';
import { couponCodeSchema } from './pricing.js';
import { civilDateSchema, dateTimeSchema, moneySchema, uuidSchema } from './primitives.js';

/**
 * Pedido público (API §4.1, §4.3; S5). O cliente manda pessoas, escolhas e aceites; preço, lote, elegibilidade e
 * vagas são decididos no servidor. Uma pessoa aparece uma vez (por `ref`) e pode estar em vários itens.
 */

const REF = /^[a-z0-9][a-z0-9_-]{0,19}$/i;
export const participantRefSchema = z.string().regex(REF, { error: 'Referência inválida' });

export const personDocumentSchema = z
  .strictObject({
    type: z.enum(['CPF', 'PASSPORT']),
    number: z.string().trim().min(3).max(30),
  })
  .superRefine((d, ctx) => {
    if (d.type === 'CPF' && !isValidCpf(d.number)) {
      ctx.addIssue({ code: 'custom', path: ['number'], message: 'CPF inválido' });
    }
    if (d.type === 'PASSPORT' && !/^[A-Za-z0-9]{5,20}$/.test(d.number)) {
      ctx.addIssue({ code: 'custom', path: ['number'], message: 'Passaporte inválido' });
    }
  });

export const personSchema = z.strictObject({
  fullName: z.string().trim().min(3, { error: 'Informe o nome completo' }).max(160),
  socialName: z.string().trim().min(1).max(160).optional(),
  birthDate: civilDateSchema,
  sportSex: z.string().max(20).optional(),
  email: emailSchema.optional(),
  phone: phoneSchema.optional(),
  nationality: z.string().trim().max(60).optional(),
  isPcd: z.boolean().optional(),
  document: personDocumentSchema,
});

export const buyerSchema = personSchema.extend({ email: emailSchema });

const answerValue = z.union([
  z.string().max(2000),
  z.number().finite(),
  z.boolean(),
  z.array(z.string().max(200)).max(50),
  z.null(),
]);

export const holderRoleSchema = z.enum(['ATHLETE', 'CAPTAIN', 'STAFF']);

export const orderParticipantSchema = z.strictObject({
  ref: participantRefSchema,
  /** Dados da pessoa na primeira vez que a `ref` aparece; `self` é o comprador. */
  person: personSchema.optional(),
  guardian: z
    .strictObject({
      ref: participantRefSchema,
      relationship: z.enum(['MAE', 'PAI', 'TUTOR', 'OUTRO']),
    })
    .optional(),
  role: holderRoleSchema.optional(),
  staffRole: z.string().trim().min(1).max(40).optional(),
  answers: z.record(z.string().regex(FIELD_KEY_PATTERN), answerValue).optional(),
});

export const orderItemSchema = z.strictObject({
  divisionId: uuidSchema,
  categoryId: uuidSchema.nullable().optional(),
  teamName: z.string().trim().min(2).max(80).optional(),
  participants: z.array(orderParticipantSchema).min(1).max(30),
});

export const orderConsentSchema = z.strictObject({
  documentVersionId: uuidSchema,
  participantRef: participantRefSchema,
  grantedByRef: participantRefSchema,
});

export const paymentMethodHintSchema = z.enum(['PIX', 'CREDIT_CARD']);

export const createOrderRequestSchema = z.strictObject({
  buyer: buyerSchema,
  items: z.array(orderItemSchema).min(1).max(10),
  /** Pessoas que não se inscrevem, mas respondem por menores (ex.: responsáveis de uma equipe sub-17). */
  people: z
    .array(z.strictObject({ ref: participantRefSchema, person: personSchema }))
    .max(40)
    .optional(),
  couponCode: couponCodeSchema.optional(),
  consents: z.array(orderConsentSchema).max(400),
  marketingOptIn: z.boolean().default(false),
  paymentMethodHint: paymentMethodHintSchema.default('PIX'),
  challengeToken: z.string().max(2048).nullable().optional(),
});

/** Complemento de equipe pelo link do pedido, até o prazo (SPORTS-ENGINE §8). `self` é o comprador do pedido. */
export const addTeamMembersRequestSchema = z.strictObject({
  participants: z.array(orderParticipantSchema).min(1).max(20),
  people: z
    .array(z.strictObject({ ref: participantRefSchema, person: personSchema }))
    .max(20)
    .optional(),
  consents: z.array(orderConsentSchema).max(200),
});

export const orderStatusSchema = z.enum([
  'OPEN',
  'PAID',
  'EXPIRED',
  'CANCELLED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
]);

export const registrationStatusSchema = z.enum([
  'PENDING',
  'CONFIRMED',
  'EXPIRED',
  'WAITLISTED',
  'CANCELLED',
  'REFUND_PENDING',
  'REFUNDED',
  'TRANSFERRED',
]);

export const publicOrderItemSchema = z.object({
  registrationCode: z.string(),
  status: registrationStatusSchema,
  division: z.string(),
  category: z.string().nullable(),
  teamName: z.string().nullable(),
  /** Nome abreviado ("Maria S."): o link do pedido não expõe o cadastro completo. */
  participant: z.string(),
  unitPrice: moneySchema,
  discount: moneySchema,
  serviceFee: moneySchema,
  total: moneySchema,
  /** Só depois de confirmada; identificador opaco do QR (PRD RF62). */
  checkinToken: z.string().nullable(),
  flags: z.array(z.string()),
});

export const publicOrderResponseSchema = z.object({
  orderId: uuidSchema,
  publicToken: z.string(),
  status: orderStatusSchema,
  expiresAt: dateTimeSchema,
  paidAt: dateTimeSchema.nullable(),
  event: z.object({ name: z.string(), slug: z.string(), startsAt: dateTimeSchema, timezone: z.string() }),
  subtotal: moneySchema,
  discount: moneySchema,
  serviceFee: moneySchema,
  total: moneySchema,
  items: z.array(publicOrderItemSchema),
});

// Painel: lista de inscrições (RBAC §5; S5-08).

export const registrationListQuerySchema = z.strictObject({
  status: registrationStatusSchema.optional(),
  divisionId: uuidSchema.optional(),
  q: z.string().trim().min(2).max(80).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const registrationListItemSchema = z.object({
  id: uuidSchema,
  code: z.string(),
  status: registrationStatusSchema,
  origin: z.string(),
  division: z.object({ id: uuidSchema, name: z.string() }),
  categories: z.array(z.string()),
  teamName: z.string().nullable(),
  flags: z.array(z.string()),
  createdAt: dateTimeSchema,
  confirmedAt: dateTimeSchema.nullable(),
  holders: z.array(
    z.object({
      participantId: uuidSchema,
      role: holderRoleSchema,
      staffRole: z.string().nullable(),
      /** Nome social, quando houver. */
      name: z.string(),
      age: z.number().int().nullable(),
      /** Projeção `personal` (RBAC §5): `registrations.read` + `participants.read_contact`. */
      birthDate: civilDateSchema.optional(),
      sportSex: z.string().nullable().optional(),
      /** Projeção `contact`: `participants.read_contact`. */
      email: z.string().nullable().optional(),
      phone: z.string().nullable().optional(),
      /** Completo com `participants.read_document`; senão mascarado (`***.456.789-**`). */
      document: z.string().nullable(),
    }),
  ),
  /** Respostas `COMMON` (projeção `personal`). Listas nunca trazem `SENSITIVE` nem `HEALTH` (RBAC §5). */
  answers: z.record(z.string(), answerValue).optional(),
  /** Projeção `financial`: `orders.read`. */
  order: z.object({ total: moneySchema, status: orderStatusSchema }).nullable().optional(),
});

/** Lista paginada por cursor: `meta.nextCursor` no envelope (API §2.4). */
export const registrationListResponseSchema = z.array(registrationListItemSchema);

export const participantExportRequestSchema = z.strictObject({
  columns: z
    .array(
      z.enum([
        'code',
        'status',
        'division',
        'category',
        'teamName',
        'role',
        'fullName',
        'birthDate',
        'sportSex',
        'email',
        'phone',
        'document',
        'answers',
      ]),
    )
    .min(1)
    .max(13),
  status: z.array(registrationStatusSchema).min(1).max(8).default(['CONFIRMED']),
  divisionId: uuidSchema.optional(),
});

export const participantExportResponseSchema = z.object({
  id: uuidSchema,
  rowCount: z.number().int(),
  expiresAt: dateTimeSchema,
  downloadPath: z.string(),
});

export type Person = z.output<typeof personSchema>;
export type CreateOrderRequest = z.output<typeof createOrderRequestSchema>;
export type OrderItemRequest = z.output<typeof orderItemSchema>;
export type AddTeamMembersRequest = z.output<typeof addTeamMembersRequestSchema>;
export type PublicOrderResponse = z.infer<typeof publicOrderResponseSchema>;
export type RegistrationListQuery = z.output<typeof registrationListQuerySchema>;
export type RegistrationListItem = z.infer<typeof registrationListItemSchema>;
export type RegistrationListResponse = z.infer<typeof registrationListResponseSchema>;
export type ParticipantExportRequest = z.output<typeof participantExportRequestSchema>;
export type ParticipantExportResponse = z.infer<typeof participantExportResponseSchema>;
export type AnswerValue = z.infer<typeof answerValue>;
