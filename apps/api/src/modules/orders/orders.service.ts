import { Injectable } from '@nestjs/common';
import { randomToken } from '@crm/crypto';
import { fromDbCents, normalizeDocument, toDbCents, uuidv7, type ProblemFieldError } from '@crm/shared-types';
import {
  assessProfile,
  civilDateIn,
  evaluate,
  evaluateTeam,
  evaluationContext,
  isTeamOnly,
  type EvaluationContext,
  type Facts,
  type Rule,
  type TeamRule,
} from '@crm/sport-engine';
import type {
  AddTeamMembersRequest,
  AnswerValue,
  CreateOrderRequest,
  Person,
  PublicOrderResponse,
} from '@crm/validation';
import { Prisma, type HolderRole } from '@prisma/client';
import { ApiError } from '../../common/errors/api-error';
import { OutboxService } from '../../common/notifications/outbox.service';
import { PrismaService } from '../../database/prisma.service';
import { TenantDb } from '../../database/tenant-db';
import {
  civil,
  divisionInclude,
  fieldInfo,
  storedRule,
  storedRuleOrTeam,
  storedTeam,
  type CategoryRow,
  type DivisionRow,
} from '../events/structure-store';
import { DataKeyService } from '../organizations/data-keys.service';
import { DocumentHasher } from '../organizations/document-hasher';
import { syncInventory } from '../pricing/inventory';
import { COUPON_MESSAGES, quote, registrationSituation } from '../pricing/pricing';
import {
  ADULT_AGE,
  checkConsents,
  registrationCode,
  resolveGuardians,
  resolvePeople,
  shortName,
  validateAnswers,
  type ConsentToRecord,
  type FormFieldDef,
  type RequiredDocument,
  type ResolvedPerson,
} from './order-rules';
import { convertReservations, recordReservations, reserve, soldOutMessage, type Want } from './reservations';

type Tx = Prisma.TransactionClient;

/** Inscrições que ocupam o lugar do participante na divisão (PRD RF39). */
export const ACTIVE_REGISTRATION = ['PENDING', 'CONFIRMED', 'WAITLISTED', 'REFUND_PENDING'] as const;

export const PARTICIPANT_DOCUMENT_COLUMN = 'participants.document';
export const HEALTH_ANSWER_COLUMN = 'registration_answers.value';

export interface OrderRequestMeta {
  ip: string | null;
  userAgent: string | null;
}

interface PlannedHolder {
  ref: string;
  role: HolderRole;
  staffRole: string | null;
  answers: Map<string, AnswerValue>;
}

interface PlannedItem {
  index: number;
  division: DivisionRow;
  entryCategory: CategoryRow | null;
  classification: CategoryRow[];
  teamName: string | null;
  holders: PlannedHolder[];
  referenceDate: string;
  facts: Record<string, Facts>;
  flags: string[];
}

const fail = (code: 'VALIDATION_FAILED' | 'BUSINESS_RULE' | 'NOT_ELIGIBLE', errors: ProblemFieldError[]) => {
  if (errors.length > 0) throw new ApiError(code, errors[0]!.message, errors);
};

const isAthlete = (role: HolderRole) => role === 'ATHLETE' || role === 'CAPTAIN';

/** Chave de deduplicação do documento (PRD RF52): CPF; estrangeiro por passaporte + nascimento. */
const documentKey = (p: Person) =>
  p.document.type === 'CPF'
    ? normalizeDocument(p.document.number)
    : `PASSPORT${normalizeDocument(p.document.number)}${p.birthDate.replace(/-/g, '')}`;

/**
 * Pedido público (API §4.1; S5-01, S5-03 a S5-05). Tudo numa transação no contexto da organização do evento:
 * validação, participantes sem sobrescrita, elegibilidade, duplicidade, preço, reservas em ordem, inscrições,
 * aceites e outbox. A primeira linha de inventário travada é a do **evento**: pedidos do mesmo evento passam um
 * de cada vez pelo trecho que decide vaga e duplicidade, sem deadlock e sem vender acima da capacidade.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly db: TenantDb,
    private readonly keys: DataKeyService,
    private readonly hasher: DocumentHasher,
    private readonly outbox: OutboxService,
  ) {}

  async resolveEvent(slug: string): Promise<{ id: string; organizationId: string }> {
    const rows = await this.prisma.$queryRaw<{ id: string; organization_id: string }[]>`
      SELECT id, organization_id FROM crm_public_event(${slug})`;
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    return { id: row.id, organizationId: row.organization_id };
  }

  async create(
    slug: string,
    req: CreateOrderRequest,
    idempotencyKey: string,
    meta: OrderRequestMeta,
  ): Promise<PublicOrderResponse> {
    const { id: eventId, organizationId } = await this.resolveEvent(slug);
    return this.db.run({ organizationId, userId: null }, async (tx) => {
      const now = new Date();
      const event = await tx.event.findUniqueOrThrow({
        where: { id: eventId },
        include: {
          organization: {
            select: { platformFeeBps: true, platformFeeFixedCents: true, dataKeyCiphertext: true },
          },
        },
      });
      const situation = registrationSituation(event, true, now);
      if (situation !== 'OPEN') {
        throw new ApiError(
          'REGISTRATION_CLOSED',
          situation === 'NOT_OPEN'
            ? 'As inscrições ainda não abriram.'
            : situation === 'PAUSED'
              ? 'As inscrições estão pausadas.'
              : 'As inscrições estão encerradas.',
        );
      }
      // Atalho sob carga: evento já lotado é recusado com uma leitura simples, sem esperar a trava da linha do
      // evento que os pedidos em andamento seguram. A reserva condicional mais abaixo continua sendo a garantia.
      const eventStock = await tx.inventory.findFirst({
        where: { eventId, scope: 'EVENT', scopeId: eventId },
        select: { capacity: true, reserved: true, sold: true },
      });
      if (eventStock?.capacity != null && eventStock.reserved + eventStock.sold >= eventStock.capacity) {
        throw new ApiError('SOLD_OUT', 'Não há mais vagas neste evento.', [
          { path: 'items', code: 'SOLD_OUT', message: soldOutMessage('EVENT') },
        ]);
      }
      const today = civilDateIn(now, event.timezone);

      // 1. Pessoas, responsáveis, estrutura, respostas, elegibilidade e aceites: nada disso trava nada.
      const { people, errors: peopleErrors } = resolvePeople(req, today);
      for (const p of people.values()) {
        if (p.person.sportSex && !event.sportSexValues.includes(p.person.sportSex)) {
          peopleErrors.push({
            path: p.isBuyer ? 'buyer.sportSex' : `people.${p.ref}.sportSex`,
            code: 'INVALID',
            message: `Sexo esportivo deve ser um de: ${event.sportSexValues.join(', ')}.`,
          });
        }
      }
      fail('VALIDATION_FAILED', peopleErrors);
      const { guardians, errors: guardianErrors } = resolveGuardians(req, people);
      fail('BUSINESS_RULE', guardianErrors);

      const plan = await this.plan(tx, event, req, people, now);
      const holderRefs = [...new Set(plan.flatMap((i) => i.holders.map((h) => h.ref)))];
      const documents = await this.requiredDocuments(tx, eventId);
      const { records: consents, errors: consentErrors } = checkConsents(
        req.consents,
        holderRefs,
        people,
        guardians,
        documents,
      );
      fail('BUSINESS_RULE', consentErrors);

      // 2. Participantes (sem sobrescrever cadastro existente, API §4.3).
      const dataKey = await this.keys.key(organizationId, event.organization.dataKeyCiphertext);
      const participants = await this.upsertParticipants(tx, organizationId, dataKey, people);
      const buyerId = participants.get('self')!.id;
      await this.recordGuardianships(tx, organizationId, guardians, participants);

      // 3. Vaga do evento: a partir daqui, um pedido por vez neste evento.
      await this.ensureInventory(tx, eventId, plan);
      const eventWant: Want = { scope: 'EVENT', scopeId: eventId, quantity: plan.length, path: 'items' };
      const reserved = await reserve(tx, eventId, [eventWant]);

      // 4. Duplicidade (PRD RF39), serializada pelo passo 3.
      await this.checkDuplicates(tx, plan, participants);

      // 5. Divisões e categorias; depois o lote vigente, lido já com a vaga da divisão travada.
      const scoped: Want[] = plan.flatMap((item) => [
        {
          scope: 'DIVISION' as const,
          scopeId: item.division.id,
          quantity: 1,
          path: `items.${item.index}.divisionId`,
        },
        ...[item.entryCategory, ...item.classification]
          .filter((c): c is CategoryRow => c !== null)
          .map((c) => ({
            scope: 'CATEGORY' as const,
            scopeId: c.id,
            quantity: 1,
            path: `items.${item.index}.categoryId`,
          })),
      ]);
      for (const [k, v] of await reserve(tx, eventId, scoped)) reserved.set(k, v);
      const batches = await this.pickBatches(tx, plan, now);
      const batchWants: Want[] = plan.map((item) => ({
        scope: 'BATCH',
        scopeId: batches.get(item.division.id)!.id,
        quantity: 1,
        path: `items.${item.index}.divisionId`,
      }));
      for (const [k, v] of await reserve(tx, eventId, batchWants)) reserved.set(k, v);

      // 6. Preço no servidor (PRD RF25), cupom com limite global e por pessoa.
      const priced = await this.price(tx, event, req.couponCode, plan, batches, buyerId, now);

      // 7. Pedido, inscrições, aceites, reservas e e-mail.
      const free = priced.result.total.amount === 0;
      const orderId = uuidv7();
      const publicToken = randomToken(16);
      const minutes =
        req.paymentMethodHint === 'CREDIT_CARD' ? event.reservationMinutesCard : event.reservationMinutesPix;
      const expiresAt = new Date(now.getTime() + minutes * 60_000);
      await tx.order.create({
        data: {
          id: orderId,
          organizationId,
          eventId,
          buyerParticipantId: buyerId,
          publicToken,
          idempotencyKey,
          status: free ? 'PAID' : 'OPEN',
          subtotalCents: toDbCents(priced.result.subtotal),
          discountCents: toDbCents(priced.result.discount),
          serviceFeeCents: toDbCents(priced.result.serviceFee),
          totalCents: toDbCents(priced.result.total),
          expiresAt,
          paidAt: free ? now : null,
        },
      });

      const codes = await this.nextCodes(tx, event, plan.length);
      const registrationIds: string[] = [];
      for (const [n, item] of plan.entries()) {
        const registrationId = uuidv7();
        registrationIds.push(registrationId);
        await this.createRegistration(tx, {
          organizationId,
          eventId,
          registrationId,
          code: codes[n]!,
          item,
          free,
          now,
          participants,
          dataKey,
          fields: priced.fieldsByDivision.get(item.division.id)!,
        });
        const p = priced.result.items[n]!;
        await tx.orderItem.create({
          data: {
            id: uuidv7(),
            organizationId,
            orderId,
            registrationId,
            batchId: batches.get(item.division.id)!.id,
            couponId: p.couponApplied ? priced.couponId : null,
            unitPriceCents: toDbCents(p.unitPrice),
            discountCents: toDbCents(p.discount),
            serviceFeeCents: toDbCents(p.serviceFee),
            totalCents: toDbCents(p.total),
          },
        });
      }
      await this.recordConsents(tx, organizationId, consents, plan, registrationIds, participants, meta);
      if (req.marketingOptIn) {
        await tx.consentRecord.create({
          data: {
            id: uuidv7(),
            organizationId,
            subjectParticipantId: buyerId,
            grantedByParticipantId: buyerId,
            purpose: 'MARKETING',
            legalBasis: 'CONSENT',
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
        });
      }

      const quantities = new Map<string, number>();
      for (const w of [eventWant, ...scoped, ...batchWants]) {
        const id = reserved.get(`${w.scope}:${w.scopeId}`)!;
        quantities.set(id, (quantities.get(id) ?? 0) + w.quantity);
      }
      await recordReservations(tx, {
        organizationId,
        orderId,
        expiresAt,
        rows: [...quantities].map(([inventoryId, quantity]) => ({ inventoryId, quantity })),
      });
      if (free) await convertReservations(tx, orderId);

      const view = await this.view(tx, orderId);
      await this.notify(tx, organizationId, req.buyer, view, free);
      return view;
    });
  }

  /** Pedido pelo link de acompanhamento (API §4.2). */
  async findByToken(token: string): Promise<PublicOrderResponse> {
    if (!/^[A-Za-z0-9_-]{22,64}$/.test(token)) throw new ApiError('NOT_FOUND');
    const rows = await this.prisma.$queryRaw<{ id: string; organization_id: string }[]>`
      SELECT id, organization_id FROM crm_public_order(${token})`;
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    return this.db.run({ organizationId: row.organization_id, userId: null }, async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return this.view(tx, row.id);
    });
  }

  /**
   * Complemento de equipe pelo link do pedido (S5-04; SPORTS-ENGINE §8): até o prazo de membros (ou o fim das
   * inscrições) e até o máximo de atletas. As regras da equipe são reavaliadas com todos os membros; se não
   * fecharem, a inscrição fica com a pendência `TEAM_INVALID`, visível ao capitão e ao organizador.
   */
  async addTeamMembers(
    token: string,
    code: string,
    req: AddTeamMembersRequest,
    meta: OrderRequestMeta,
  ): Promise<PublicOrderResponse> {
    if (!/^[A-Za-z0-9_-]{22,64}$/.test(token)) throw new ApiError('NOT_FOUND');
    const rows = await this.prisma.$queryRaw<{ id: string; organization_id: string }[]>`
      SELECT id, organization_id FROM crm_public_order(${token})`;
    const found = rows[0];
    if (!found) throw new ApiError('NOT_FOUND');
    const organizationId = found.organization_id;
    return this.db.run({ organizationId, userId: null }, async (tx) => {
      const now = new Date();
      const item = await tx.orderItem.findFirst({
        where: { orderId: found.id, registration: { code } },
        include: {
          order: { include: { organization: { select: { dataKeyCiphertext: true } } } },
          registration: {
            include: {
              division: { include: { currentVersion: true } },
              event: true,
              holders: { where: { removedAt: null } },
              categories: {
                where: { supersededAt: null },
                include: { categoryVersion: { include: { category: true } } },
              },
            },
          },
        },
      });
      if (!item) throw new ApiError('NOT_FOUND');
      const registration = item.registration;
      const event = registration.event;
      if (registration.division.entryType !== 'TEAM') {
        throw new ApiError('BUSINESS_RULE', 'Só inscrições de equipe recebem membros.');
      }
      if (!['PENDING', 'CONFIRMED'].includes(registration.status)) {
        throw new ApiError('INVALID_STATE_TRANSITION', 'Esta inscrição não está ativa.');
      }
      const team = storedTeam(registration.division.currentVersion!.teamConfig)!;
      const deadline = team.membersDeadline ? new Date(team.membersDeadline) : event.registrationClosesAt;
      if (now >= deadline) {
        throw new ApiError(
          'BUSINESS_RULE',
          'O prazo para completar a equipe terminou. Fale com o organizador.',
          [{ path: 'participants', code: 'MEMBERS_DEADLINE_PASSED', message: 'Prazo encerrado.' }],
        );
      }

      const buyerRow = await tx.participant.findUniqueOrThrow({
        where: { id: item.order.buyerParticipantId },
      });
      const buyer: Person & { email: string } = {
        fullName: buyerRow.fullName,
        birthDate: civil(buyerRow.birthDate)!,
        ...(buyerRow.sportSex && { sportSex: buyerRow.sportSex }),
        email: buyerRow.email ?? 'comprador@invalid.local',
        // Só para a checagem de documento repetido dentro do pedido; o comprador não é regravado.
        document: { type: 'PASSPORT', number: `ZZ${buyerRow.id.replace(/-/g, '').slice(0, 16)}` },
      };
      const synthetic: CreateOrderRequest = {
        buyer,
        people: req.people,
        items: [
          {
            divisionId: registration.divisionId,
            categoryId:
              registration.categories.find((c) => c.categoryVersion.category.kind === 'ENTRY')
                ?.categoryVersion.categoryId ?? null,
            teamName: registration.teamName ?? undefined,
            participants: req.participants,
          },
        ],
        consents: req.consents,
        marketingOptIn: false,
        paymentMethodHint: 'PIX',
      };
      const today = civilDateIn(now, event.timezone);
      const { people, errors } = resolvePeople(synthetic, today);
      fail('VALIDATION_FAILED', errors);
      const { guardians, errors: guardianErrors } = resolveGuardians(synthetic, people);
      fail('BUSINESS_RULE', guardianErrors);

      const snapshot = registration.factsSnapshot as {
        referenceDate?: string;
        participants?: Record<string, Facts>;
      };
      const athleteHolders = registration.holders.filter((h) => isAthlete(h.role));
      const [planned] = await this.plan(tx, event, synthetic, people, now, {
        facts: athleteHolders.map((h) => snapshot.participants?.[h.participantId] ?? {}),
        athletes: athleteHolders.length,
      });
      const newRefs = [...new Set(planned!.holders.map((h) => h.ref))];
      const documents = await this.requiredDocuments(tx, event.id);
      const { records, errors: consentErrors } = checkConsents(
        req.consents,
        newRefs,
        people,
        guardians,
        documents,
      );
      fail('BUSINESS_RULE', consentErrors);

      const dataKey = await this.keys.key(organizationId, item.order.organization.dataKeyCiphertext);
      const others = new Map([...people].filter(([ref]) => ref !== 'self'));
      const participants = await this.upsertParticipants(tx, organizationId, dataKey, others);
      participants.set('self', { id: buyerRow.id, existing: true, divergent: false, submitted: {} });
      const already = new Set(registration.holders.map((h) => h.participantId));
      for (const ref of newRefs) {
        if (already.has(participants.get(ref)!.id)) {
          throw new ApiError('DUPLICATE_REGISTRATION', 'Esta pessoa já está na equipe.', [
            { path: 'participants', code: 'DUPLICATE_REGISTRATION', message: 'Já está na equipe.' },
          ]);
        }
      }
      await this.recordGuardianships(tx, organizationId, guardians, participants);

      // Mesma serialização do pedido: trava a vaga do evento antes de checar duplicidade.
      await tx.$queryRaw`SELECT id FROM inventory WHERE event_id = ${event.id}::uuid AND scope = 'EVENT' FOR UPDATE`;
      await this.checkDuplicates(tx, [planned!], participants);

      await tx.registrationHolder.createMany({
        data: planned!.holders.map((h) => {
          const p = participants.get(h.ref)!;
          return {
            id: uuidv7(),
            organizationId,
            registrationId: registration.id,
            participantId: p.id,
            role: h.role,
            staffRole: h.staffRole,
            submittedData: p.existing && h.ref !== 'self' ? p.submitted : Prisma.DbNull,
          };
        }),
      });
      const fieldRows = await tx.formField.findMany({
        where: {
          eventId: event.id,
          archivedAt: null,
          OR: [{ divisionId: null }, { divisionId: registration.divisionId }],
        },
      });
      const fields = new Map(fieldRows.map((f) => [f.key, f]));
      const answers = planned!.holders.flatMap((h) =>
        [...h.answers].map(([key, value]) => {
          const field = fields.get(key)!;
          const health = field.dataClass === 'HEALTH';
          return {
            id: uuidv7(),
            organizationId,
            registrationId: registration.id,
            participantId: participants.get(h.ref)!.id,
            formFieldId: field.id,
            value: health ? Prisma.DbNull : (value as Prisma.InputJsonValue),
            valueEncrypted: health
              ? new Uint8Array(
                  this.keys.encrypt(dataKey, organizationId, HEALTH_ANSWER_COLUMN, JSON.stringify(value)),
                )
              : null,
          };
        }),
      );
      if (answers.length > 0) await tx.registrationAnswer.createMany({ data: answers });
      await this.recordConsents(
        tx,
        organizationId,
        records,
        [planned!],
        [registration.id],
        participants,
        meta,
      );

      const flags = registration.flags.filter((f) => f !== 'TEAM_INVALID' && f !== 'TEAM_INCOMPLETE');
      flags.push(...planned!.flags.filter((f) => f === 'TEAM_INVALID'));
      if (planned!.holders.some((h) => h.ref !== 'self' && participants.get(h.ref)!.divergent)) {
        if (!flags.includes('DATA_DIVERGENCE')) flags.push('DATA_DIVERGENCE');
      }
      const newFacts = Object.fromEntries(
        Object.entries(planned!.facts).map(([ref, f]) => [participants.get(ref)!.id, f]),
      );
      await tx.registration.update({
        where: { id: registration.id },
        data: {
          flags,
          factsSnapshot: {
            referenceDate: snapshot.referenceDate ?? planned!.referenceDate,
            participants: { ...(snapshot.participants ?? {}), ...newFacts },
          } as Prisma.InputJsonValue,
        },
      });
      return this.view(tx, found.id);
    });
  }

  // ---------------------------------------------------------------------------------------------------------

  private async plan(
    tx: Tx,
    event: { id: string; startsAt: Date; timezone: string },
    req: CreateOrderRequest,
    people: ReadonlyMap<string, ResolvedPerson>,
    now: Date,
    /** Complemento de equipe (SPORTS-ENGINE §8): membros que já estão na inscrição. */
    existing?: { facts: Facts[]; athletes: number },
  ): Promise<PlannedItem[]> {
    const divisionIds = [...new Set(req.items.map((i) => i.divisionId))];
    const [divisions, fieldRows] = await Promise.all([
      tx.division.findMany({
        where: { eventId: event.id, id: { in: divisionIds }, archivedAt: null },
        include: divisionInclude,
      }),
      tx.formField.findMany({
        where: { eventId: event.id, archivedAt: null },
        orderBy: [{ sortOrder: 'asc' }],
      }),
    ]);
    const byId = new Map(divisions.map((d) => [d.id, d]));
    const ctx = evaluationContext(fieldRows.map(fieldInfo));
    const errors: ProblemFieldError[] = [];
    const notEligible: ProblemFieldError[] = [];
    const seen = new Set<string>();
    const planned: PlannedItem[] = [];

    req.items.forEach((item, index) => {
      const path = `items.${index}`;
      const division = byId.get(item.divisionId);
      if (!division?.currentVersion) {
        errors.push({
          path: `${path}.divisionId`,
          code: 'DIVISION_UNKNOWN',
          message: 'Divisão não encontrada neste evento.',
        });
        return;
      }
      const version = division.currentVersion;
      const team = division.entryType === 'TEAM' ? storedTeam(version.teamConfig) : null;
      const fields: FormFieldDef[] = fieldRows
        .filter((f) => f.divisionId === null || f.divisionId === division.id)
        .map((f) => ({
          id: f.id,
          key: f.key,
          label: f.label,
          type: f.type,
          options: Array.isArray(f.options) ? (f.options as string[]) : null,
          required: f.required,
          dataClass: f.dataClass,
          usableInRules: f.usableInRules,
        }));

      // Papéis.
      const holders: PlannedHolder[] = [];
      item.participants.forEach((p, j) => {
        const at = `${path}.participants.${j}`;
        const role: HolderRole = p.role ?? 'ATHLETE';
        if (!team && role !== 'ATHLETE') {
          errors.push({
            path: `${at}.role`,
            code: 'ROLE_INVALID',
            message: 'Divisão individual não tem capitão nem comissão.',
          });
        }
        if (role === 'STAFF') {
          if (!team?.staffRoles.includes(p.staffRole ?? '')) {
            errors.push({
              path: `${at}.staffRole`,
              code: 'STAFF_ROLE_INVALID',
              message: `Função da comissão deve ser uma de: ${(team?.staffRoles ?? []).join(', ') || 'nenhuma'}.`,
            });
          }
          if ((people.get(p.ref)?.age ?? 0) < ADULT_AGE) {
            errors.push({
              path: `${at}.ref`,
              code: 'STAFF_MINOR',
              message: 'A comissão técnica precisa ser maior de idade.',
            });
          }
        } else if (p.staffRole) {
          errors.push({
            path: `${at}.staffRole`,
            code: 'STAFF_ROLE_INVALID',
            message: 'Só a comissão técnica tem função.',
          });
        }
        const key = `${division.id}:${p.ref}`;
        if (seen.has(key)) {
          errors.push({
            path: `${at}.ref`,
            code: 'DUPLICATE_IN_ORDER',
            message: 'A mesma pessoa aparece duas vezes nesta divisão.',
          });
        }
        seen.add(key);
        const { values, errors: answerErrors } =
          role === 'STAFF'
            ? { values: new Map<string, AnswerValue>(), errors: [] }
            : validateAnswers(p.answers, fields, `${at}.answers`);
        if (role === 'STAFF' && p.answers && Object.keys(p.answers).length > 0) {
          errors.push({
            path: `${at}.answers`,
            code: 'FIELD_UNKNOWN',
            message: 'A comissão técnica não responde ao formulário.',
          });
        }
        errors.push(...answerErrors);
        holders.push({
          ref: p.ref,
          role,
          staffRole: role === 'STAFF' ? (p.staffRole ?? null) : null,
          answers: values,
        });
      });
      const athletes = holders.filter((h) => isAthlete(h.role));

      if (!team) {
        if (item.participants.length !== 1) {
          errors.push({
            path: `${path}.participants`,
            code: 'ONE_PARTICIPANT',
            message: 'Inscrição individual tem uma pessoa.',
          });
        }
        if (item.teamName) {
          errors.push({
            path: `${path}.teamName`,
            code: 'TEAM_NAME_NOT_ALLOWED',
            message: 'Divisão individual não tem equipe.',
          });
        }
      } else if (existing) {
        if (holders.some((h) => h.role === 'CAPTAIN')) {
          errors.push({
            path: `${path}.participants`,
            code: 'ROLE_INVALID',
            message: 'A equipe já tem capitão.',
          });
        }
        if (existing.athletes + athletes.length > team.maxMembers) {
          errors.push({
            path: `${path}.participants`,
            code: 'TEAM_SIZE',
            message: `A equipe pode ter no máximo ${team.maxMembers} atletas (já tem ${existing.athletes}).`,
          });
        }
      } else {
        if (!item.teamName)
          errors.push({ path: `${path}.teamName`, code: 'REQUIRED', message: 'Informe o nome da equipe.' });
        if (holders.filter((h) => h.role === 'CAPTAIN').length !== 1) {
          errors.push({
            path: `${path}.participants`,
            code: 'CAPTAIN_REQUIRED',
            message: 'A equipe precisa de exatamente um capitão.',
          });
        }
        if (athletes.length < team.minMembers || athletes.length > team.maxMembers) {
          errors.push({
            path: `${path}.participants`,
            code: 'TEAM_SIZE',
            message: `A equipe precisa ter de ${team.minMembers} a ${team.maxMembers} atletas (tem ${athletes.length}).`,
          });
        }
      }

      // Elegibilidade com os dados enviados (API §4.3).
      const assessDivision = {
        id: division.id,
        name: division.name,
        entryType: division.entryType,
        ageReference: version.ageReference,
        ageReferenceDate: civil(version.ageReferenceDate),
        eligibility: storedRule(version.eligibility),
        memberRule: (team?.memberRule as Rule | undefined) ?? null,
        categories: division.categories.map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          group: c.classificationGroup,
          eligibility: storedRuleOrTeam(c.currentVersion!.eligibility),
        })),
      };
      const facts: Record<string, Facts> = {};
      let referenceDate = '';
      const assessments = athletes.map((h) => {
        const who = people.get(h.ref)!;
        const usable = Object.fromEntries(
          fields
            .filter((f) => f.usableInRules && h.answers.has(f.key))
            .map((f) => [f.key, h.answers.get(f.key) as string | number | boolean]),
        );
        const [a] = assessProfile(
          {
            birthDate: who.person.birthDate,
            sportSex: who.person.sportSex ?? null,
            nationality: who.person.nationality ?? null,
            isPcd: who.person.isPcd ?? null,
            fields: usable,
          },
          [assessDivision],
          event,
          ctx,
        );
        facts[h.ref] = a!.facts;
        referenceDate = a!.referenceDate;
        if (!a!.eligible) {
          notEligible.push({
            path: `${path}.participants.${item.participants.findIndex((p) => p.ref === h.ref)}`,
            code: 'NOT_ELIGIBLE',
            message: `${who.person.fullName} não pode se inscrever em ${division.name}: ${a!.reasons.map((r) => r.message).join('; ')}`,
          });
        }
        return a!;
      });
      const local: EvaluationContext = { ...ctx, ageReferenceDate: referenceDate };
      const memberFacts = [...(existing?.facts ?? []), ...athletes.map((h) => facts[h.ref]!)];
      const totalAthletes = (existing?.athletes ?? 0) + athletes.length;
      const categoryFits = (c: CategoryRow): { ok: boolean; reasons: string[] } => {
        const r = storedRuleOrTeam(c.currentVersion!.eligibility);
        if (!r) return { ok: true, reasons: [] };
        if (isTeamOnly(r)) {
          const e = evaluateTeam(r as TeamRule, memberFacts, local);
          return { ok: e.ok, reasons: e.reasons.map((x) => x.message) };
        }
        const results = memberFacts.map((f) => evaluate(r as Rule, f, local));
        return {
          ok: results.every((x) => x.ok),
          reasons: results.flatMap((x) => x.reasons.map((y) => y.message)),
        };
      };

      const flags: string[] = [];
      if (team?.teamRule && memberFacts.length > 0) {
        const e = evaluateTeam(team.teamRule, memberFacts, local);
        if (!e.ok) {
          const deadline = team.membersDeadline ? new Date(team.membersDeadline) : null;
          if (existing || (deadline && deadline > now && totalAthletes < team.maxMembers))
            flags.push('TEAM_INVALID');
          else {
            notEligible.push({
              path: `${path}.participants`,
              code: 'TEAM_RULE',
              message: `A equipe não atende às regras: ${e.reasons.map((r) => r.message).join('; ')}`,
            });
          }
        }
      }

      const entryCategories = division.categories.filter((c) => c.kind === 'ENTRY');
      let entryCategory: CategoryRow | null = null;
      if (entryCategories.length > 0) {
        entryCategory = entryCategories.find((c) => c.id === item.categoryId) ?? null;
        if (!entryCategory) {
          errors.push({
            path: `${path}.categoryId`,
            code: item.categoryId ? 'CATEGORY_UNKNOWN' : 'REQUIRED',
            message: item.categoryId ? 'Categoria inexistente nesta divisão.' : 'Escolha a categoria.',
          });
        } else if (assessments.length > 0) {
          const fit = categoryFits(entryCategory);
          if (!fit.ok) {
            notEligible.push({
              path: `${path}.categoryId`,
              code: 'NOT_ELIGIBLE',
              message: `Não atende à categoria ${entryCategory.name}: ${fit.reasons.join('; ')}`,
            });
          }
        }
      } else if (item.categoryId) {
        errors.push({
          path: `${path}.categoryId`,
          code: 'CATEGORY_UNKNOWN',
          message: 'Esta divisão não tem categorias de inscrição.',
        });
      }

      // Classificação: a primeira categoria elegível de cada grupo (SPORTS-ENGINE §6).
      const groups = new Map<string, CategoryRow[]>();
      for (const c of division.categories.filter((c) => c.kind === 'CLASSIFICATION')) {
        const g = c.classificationGroup ?? '';
        groups.set(g, [...(groups.get(g) ?? []), c]);
      }
      const classification: CategoryRow[] = [];
      if (assessments.length > 0 && !existing) {
        for (const list of groups.values()) {
          const fit = list.find((c) => categoryFits(c).ok);
          if (fit) classification.push(fit);
        }
      }

      planned.push({
        index,
        division,
        entryCategory,
        classification,
        teamName: item.teamName ?? null,
        holders,
        referenceDate,
        facts,
        flags,
      });
    });
    fail('VALIDATION_FAILED', errors);
    fail('NOT_ELIGIBLE', notEligible);
    return planned;
  }

  private async requiredDocuments(tx: Tx, eventId: string): Promise<RequiredDocument[]> {
    const docs = await tx.eventDocument.findMany({
      where: { eventId, currentVersionId: { not: null } },
      select: { kind: true, title: true, currentVersionId: true },
      orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
    });
    return docs.map((d) => ({ versionId: d.currentVersionId!, kind: d.kind, title: d.title }));
  }

  /**
   * Cria quem não existe e reaproveita quem já existe pelo documento, **sem alterar** o cadastro (API §4.3).
   * `createMany` com `skipDuplicates` resolve a corrida de dois pedidos com o mesmo CPF.
   */
  private async upsertParticipants(
    tx: Tx,
    organizationId: string,
    dataKey: Buffer,
    people: ReadonlyMap<string, ResolvedPerson>,
  ): Promise<
    Map<string, { id: string; existing: boolean; divergent: boolean; submitted: Prisma.InputJsonValue }>
  > {
    const result = new Map<
      string,
      { id: string; existing: boolean; divergent: boolean; submitted: Prisma.InputJsonValue }
    >();
    for (const p of people.values()) {
      const { hash, version } = this.hasher.hash(documentKey(p.person));
      const id = uuidv7();
      const person = p.person;
      await tx.participant.createMany({
        data: [
          {
            id,
            organizationId,
            fullName: person.fullName,
            socialName: person.socialName ?? null,
            email: person.email ?? null,
            phone: person.phone ?? null,
            birthDate: new Date(`${person.birthDate}T00:00:00Z`),
            sportSex: person.sportSex ?? null,
            documentType: person.document.type,
            documentEnc: new Uint8Array(
              this.keys.encrypt(
                dataKey,
                organizationId,
                PARTICIPANT_DOCUMENT_COLUMN,
                normalizeDocument(person.document.number),
              ),
            ),
            documentHash: hash,
            documentHashKeyVersion: version,
            isPcd: person.isPcd ?? false,
          },
        ],
        skipDuplicates: true,
      });
      const row = await tx.participant.findFirstOrThrow({ where: { organizationId, documentHash: hash } });
      const existing = row.id !== id;
      const submitted = {
        fullName: person.fullName,
        ...(person.socialName && { socialName: person.socialName }),
        birthDate: person.birthDate,
        ...(person.sportSex && { sportSex: person.sportSex }),
        ...(person.email && { email: person.email }),
        ...(person.phone && { phone: person.phone }),
        ...(person.isPcd !== undefined && { isPcd: person.isPcd }),
      };
      const divergent =
        existing &&
        (row.fullName !== person.fullName ||
          civil(row.birthDate) !== person.birthDate ||
          (person.sportSex !== undefined && row.sportSex !== person.sportSex) ||
          (person.email !== undefined && row.email !== person.email) ||
          (person.phone !== undefined && row.phone !== person.phone));
      result.set(p.ref, { id: row.id, existing, divergent, submitted });
    }
    return result;
  }

  private async recordGuardianships(
    tx: Tx,
    organizationId: string,
    guardians: ReadonlyMap<string, { ref: string; relationship: string }>,
    participants: ReadonlyMap<string, { id: string }>,
  ): Promise<void> {
    if (guardians.size === 0) return;
    await tx.guardianship.createMany({
      data: [...guardians].map(([minorRef, g]) => ({
        id: uuidv7(),
        organizationId,
        guardianParticipantId: participants.get(g.ref)!.id,
        minorParticipantId: participants.get(minorRef)!.id,
        relationship: g.relationship,
      })),
      skipDuplicates: true,
    });
  }

  /** Inventário completo das divisões do pedido; se faltar alguma linha (estrutura antiga), sincroniza. */
  private async ensureInventory(tx: Tx, eventId: string, plan: readonly PlannedItem[]) {
    const keys = new Set([`EVENT:${eventId}`]);
    for (const item of plan) {
      keys.add(`DIVISION:${item.division.id}`);
      for (const c of [item.entryCategory, ...item.classification]) if (c) keys.add(`CATEGORY:${c.id}`);
    }
    const rows = await tx.inventory.findMany({ where: { eventId }, select: { scope: true, scopeId: true } });
    const have = new Set(rows.map((r) => `${r.scope}:${r.scopeId}`));
    if ([...keys].some((k) => !have.has(k))) await syncInventory(tx, eventId);
    return keys;
  }

  private async checkDuplicates(
    tx: Tx,
    plan: readonly PlannedItem[],
    participants: ReadonlyMap<string, { id: string }>,
  ): Promise<void> {
    for (const item of plan) {
      const ids = item.holders.filter((h) => isAthlete(h.role)).map((h) => participants.get(h.ref)!.id);
      const taken = await tx.registrationHolder.findFirst({
        where: {
          participantId: { in: ids },
          removedAt: null,
          role: { in: ['ATHLETE', 'CAPTAIN'] },
          registration: { divisionId: item.division.id, status: { in: [...ACTIVE_REGISTRATION] } },
        },
        select: { participantId: true },
      });
      if (taken) {
        // Sem dados da inscrição existente (API §4.1 passo 4).
        throw new ApiError(
          'DUPLICATE_REGISTRATION',
          `Já existe uma inscrição desta pessoa em ${item.division.name}.`,
          [
            {
              path: `items.${item.index}`,
              code: 'DUPLICATE_REGISTRATION',
              message: `Já inscrito em ${item.division.name}.`,
            },
          ],
        );
      }
    }
  }

  /** Lote vigente de cada divisão (DATABASE §5.4), com o saldo lido depois de travar a vaga da divisão. */
  private async pickBatches(tx: Tx, plan: readonly PlannedItem[], now: Date) {
    const need = new Map<string, number>();
    for (const item of plan) need.set(item.division.id, (need.get(item.division.id) ?? 0) + 1);
    const result = new Map<string, { id: string; name: string; priceCents: bigint }>();
    for (const [divisionId, quantity] of need) {
      const batches = await tx.batch.findMany({
        where: { divisionId, active: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      });
      const inv = await tx.inventory.findMany({
        where: { scope: 'BATCH', scopeId: { in: batches.map((b) => b.id) } },
      });
      const byBatch = new Map(inv.map((r) => [r.scopeId, r]));
      const batch = batches.find((b) => {
        if (b.startsAt && b.startsAt > now) return false;
        if (b.endsAt && now >= b.endsAt) return false;
        const row = byBatch.get(b.id);
        return !row || row.capacity === null || row.capacity - row.reserved - row.sold >= quantity;
      });
      if (!batch) {
        const item = plan.find((i) => i.division.id === divisionId)!;
        throw new ApiError('SOLD_OUT', 'Não há vagas suficientes para este pedido.', [
          {
            path: `items.${item.index}.divisionId`,
            code: 'SOLD_OUT',
            message: 'Não há lote disponível nesta divisão.',
          },
        ]);
      }
      if (!byBatch.has(batch.id)) await syncInventory(tx, plan[0]!.division.eventId);
      result.set(divisionId, batch);
    }
    return result;
  }

  private async price(
    tx: Tx,
    event: {
      id: string;
      passServiceFeeToBuyer: boolean;
      organization: { platformFeeBps: number; platformFeeFixedCents: bigint };
    },
    couponCode: string | undefined,
    plan: readonly PlannedItem[],
    batches: ReadonlyMap<string, { priceCents: bigint }>,
    buyerId: string,
    now: Date,
  ) {
    const coupon = couponCode
      ? await tx.coupon.findFirst({ where: { eventId: event.id, code: couponCode } })
      : null;
    const couponError = (problem: keyof typeof COUPON_MESSAGES) =>
      new ApiError('COUPON_INVALID', COUPON_MESSAGES[problem], [
        { path: 'couponCode', code: problem, message: COUPON_MESSAGES[problem] },
      ]);
    if (couponCode && !coupon) throw couponError('INACTIVE');

    const result = quote(
      plan.map((item) => {
        const override = item.entryCategory?.currentVersion?.priceOverrideCents;
        return {
          divisionId: item.division.id,
          unitPrice: fromDbCents(override ?? batches.get(item.division.id)!.priceCents),
        };
      }),
      {
        coupon: coupon && {
          id: coupon.id,
          code: coupon.code,
          type: coupon.type,
          value: Number(coupon.value),
          maxUses: coupon.maxUses,
          usedCount: coupon.usedCount,
          minOrderCents: coupon.minOrderCents === null ? null : Number(coupon.minOrderCents),
          divisionIds: coupon.divisionIds,
          startsAt: coupon.startsAt,
          endsAt: coupon.endsAt,
          active: coupon.active,
        },
        fee: {
          passToBuyer: event.passServiceFeeToBuyer,
          bps: event.organization.platformFeeBps,
          fixedCents: Number(event.organization.platformFeeFixedCents),
        },
        now,
      },
    );
    if (result.couponProblem) throw couponError(result.couponProblem);
    if (coupon && result.items.some((i) => i.couponApplied)) {
      if (coupon.maxUsesPerPerson !== null) {
        const used = await tx.order.count({
          where: {
            buyerParticipantId: buyerId,
            status: { in: ['OPEN', 'PAID', 'PARTIALLY_REFUNDED'] },
            items: { some: { couponId: coupon.id } },
          },
        });
        if (used >= coupon.maxUsesPerPerson) throw couponError('PER_PERSON_LIMIT');
      }
      const taken = await tx.$executeRaw`
        UPDATE coupons SET used_count = used_count + 1
         WHERE id = ${coupon.id}::uuid AND (max_uses IS NULL OR used_count < max_uses)`;
      if (taken === 0) throw couponError('EXHAUSTED');
    }

    const fieldsByDivision = new Map<string, Map<string, { id: string; dataClass: string }>>();
    const fieldRows = await tx.formField.findMany({ where: { eventId: event.id, archivedAt: null } });
    for (const item of plan) {
      fieldsByDivision.set(
        item.division.id,
        new Map(
          fieldRows
            .filter((f) => f.divisionId === null || f.divisionId === item.division.id)
            .map((f) => [f.key, { id: f.id, dataClass: f.dataClass }]),
        ),
      );
    }
    return { result, couponId: coupon?.id ?? null, fieldsByDivision };
  }

  /** Códigos por evento (DATABASE §9): sequência com início aleatório, sem relação entre eventos. */
  private async nextCodes(
    tx: Tx,
    event: { id: string; organizationId: string; codePrefix: string },
    n: number,
  ) {
    const start = 10_000 + Math.floor(Math.random() * 90_000);
    await tx.$executeRaw`
      INSERT INTO event_counters (event_id, organization_id, next_value)
      VALUES (${event.id}::uuid, ${event.organizationId}::uuid, ${start})
      ON CONFLICT (event_id) DO NOTHING`;
    const rows = await tx.$queryRaw<{ next_value: number }[]>`
      UPDATE event_counters SET next_value = next_value + ${n}
       WHERE event_id = ${event.id}::uuid
      RETURNING next_value`;
    const end = rows[0]!.next_value;
    return Array.from({ length: n }, (_, i) => registrationCode(event.codePrefix, end - n + i));
  }

  private async createRegistration(
    tx: Tx,
    input: {
      organizationId: string;
      eventId: string;
      registrationId: string;
      code: string;
      item: PlannedItem;
      free: boolean;
      now: Date;
      participants: ReadonlyMap<
        string,
        { id: string; existing: boolean; divergent: boolean; submitted: Prisma.InputJsonValue }
      >;
      dataKey: Buffer;
      fields: ReadonlyMap<string, { id: string; dataClass: string }>;
    },
  ): Promise<void> {
    const { item, organizationId, registrationId } = input;
    const flags = [...item.flags];
    if (item.holders.some((h) => input.participants.get(h.ref)!.divergent)) flags.push('DATA_DIVERGENCE');
    const status = input.free ? 'CONFIRMED' : 'PENDING';
    const factsSnapshot = {
      referenceDate: item.referenceDate,
      participants: Object.fromEntries(
        Object.entries(item.facts).map(([ref, f]) => [input.participants.get(ref)!.id, f]),
      ),
    };
    await tx.registration.create({
      data: {
        id: registrationId,
        organizationId,
        eventId: input.eventId,
        divisionId: item.division.id,
        divisionVersionId: item.division.currentVersionId!,
        code: input.code,
        checkinToken: randomToken(16),
        status,
        origin: 'PUBLIC',
        teamName: item.teamName,
        factsSnapshot: factsSnapshot as Prisma.InputJsonValue,
        flags,
        confirmedAt: input.free ? input.now : null,
      },
    });
    await tx.registrationHolder.createMany({
      data: item.holders.map((h) => {
        const p = input.participants.get(h.ref)!;
        return {
          id: uuidv7(),
          organizationId,
          registrationId,
          participantId: p.id,
          role: h.role,
          staffRole: h.staffRole,
          submittedData: p.existing ? p.submitted : Prisma.DbNull,
        };
      }),
    });
    const categories = [
      ...(item.entryCategory ? [{ c: item.entryCategory, by: 'PARTICIPANT' as const }] : []),
      ...item.classification.map((c) => ({ c, by: 'SYSTEM' as const })),
    ];
    if (categories.length > 0) {
      await tx.registrationCategory.createMany({
        data: categories.map(({ c, by }) => ({
          id: uuidv7(),
          organizationId,
          registrationId,
          categoryVersionId: c.currentVersionId!,
          classificationGroup: c.classificationGroup,
          assignedBy: by,
        })),
      });
    }
    const answers = item.holders.flatMap((h) =>
      [...h.answers].map(([key, value]) => {
        const field = input.fields.get(key)!;
        const health = field.dataClass === 'HEALTH';
        return {
          id: uuidv7(),
          organizationId,
          registrationId,
          participantId: input.participants.get(h.ref)!.id,
          formFieldId: field.id,
          value: health ? Prisma.DbNull : (value as Prisma.InputJsonValue),
          valueEncrypted: health
            ? new Uint8Array(
                this.keys.encrypt(input.dataKey, organizationId, HEALTH_ANSWER_COLUMN, JSON.stringify(value)),
              )
            : null,
        };
      }),
    );
    if (answers.length > 0) await tx.registrationAnswer.createMany({ data: answers });
    await tx.registrationStatusHistory.create({
      data: {
        id: uuidv7(),
        organizationId,
        registrationId,
        fromStatus: null,
        toStatus: status,
        reason: input.free ? 'FREE_ORDER' : 'ORDER_CREATED',
        actorType: 'ATHLETE',
      },
    });
  }

  private async recordConsents(
    tx: Tx,
    organizationId: string,
    consents: readonly ConsentToRecord[],
    plan: readonly PlannedItem[],
    registrationIds: readonly string[],
    participants: ReadonlyMap<string, { id: string }>,
    meta: OrderRequestMeta,
  ): Promise<void> {
    const data: Prisma.ConsentRecordCreateManyInput[] = [];
    plan.forEach((item, n) => {
      const refs = new Set(item.holders.map((h) => h.ref));
      for (const c of consents.filter((c) => refs.has(c.participantRef))) {
        data.push({
          id: uuidv7(),
          organizationId,
          subjectParticipantId: participants.get(c.participantRef)!.id,
          grantedByParticipantId: participants.get(c.grantedByRef)!.id,
          registrationId: registrationIds[n]!,
          documentVersionId: c.document.versionId,
          purpose: `DOCUMENT:${c.document.kind}`,
          legalBasis: c.document.kind === 'MINOR_AUTHORIZATION' ? 'CONSENT' : 'CONTRACT',
          ip: meta.ip,
          userAgent: meta.userAgent,
        });
      }
    });
    if (data.length > 0) await tx.consentRecord.createMany({ data });
  }

  /** Visão pública do pedido: nome abreviado, sem documento nem contato (API §4.1). */
  async view(tx: Tx, orderId: string): Promise<PublicOrderResponse> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: {
        items: {
          orderBy: { registration: { code: 'asc' } },
          include: {
            registration: {
              include: {
                division: { select: { name: true } },
                categories: {
                  where: { supersededAt: null, categoryVersion: { category: { kind: 'ENTRY' } } },
                  include: { categoryVersion: { include: { category: { select: { name: true } } } } },
                },
                holders: {
                  where: { removedAt: null },
                  orderBy: [{ addedAt: 'asc' }],
                  include: { participant: { select: { fullName: true, socialName: true } } },
                },
              },
            },
          },
        },
      },
    });
    const event = await tx.event.findUniqueOrThrow({
      where: { id: order.eventId },
      select: { name: true, slug: true, startsAt: true, timezone: true },
    });
    return {
      orderId: order.id,
      publicToken: order.publicToken,
      status: order.status,
      expiresAt: order.expiresAt.toISOString(),
      paidAt: order.paidAt?.toISOString() ?? null,
      event: {
        name: event.name,
        slug: event.slug,
        startsAt: event.startsAt.toISOString(),
        timezone: event.timezone,
      },
      subtotal: fromDbCents(order.subtotalCents),
      discount: fromDbCents(order.discountCents),
      serviceFee: fromDbCents(order.serviceFeeCents),
      total: fromDbCents(order.totalCents),
      items: order.items.map((i) => {
        const r = i.registration;
        const lead =
          r.holders.find((h) => h.role === 'CAPTAIN') ??
          r.holders.find((h) => h.role === 'ATHLETE') ??
          r.holders[0];
        const name = lead ? shortName(lead.participant.socialName ?? lead.participant.fullName) : '';
        return {
          registrationCode: r.code,
          status: r.status,
          division: r.division.name,
          category: r.categories[0]?.categoryVersion.category.name ?? null,
          teamName: r.teamName,
          participant: name,
          unitPrice: fromDbCents(i.unitPriceCents),
          discount: fromDbCents(i.discountCents),
          serviceFee: fromDbCents(i.serviceFeeCents),
          total: fromDbCents(i.totalCents),
          checkinToken: r.status === 'CONFIRMED' ? r.checkinToken : null,
          flags: r.flags,
        };
      }),
    };
  }

  private async notify(
    tx: Tx,
    organizationId: string,
    buyer: { fullName: string; email: string },
    view: PublicOrderResponse,
    free: boolean,
  ): Promise<void> {
    const data = {
      firstName: buyer.fullName.split(/\s+/)[0]!,
      eventName: view.event.name,
      eventStartsAt: view.event.startsAt,
      eventTimezone: view.event.timezone,
      total: String(view.total.amount),
      expiresAt: view.expiresAt,
      items: JSON.stringify(
        view.items.map((i) => ({
          code: i.registrationCode,
          division: i.division,
          participant: i.participant,
          team: i.teamName,
        })),
      ),
    };
    if (free) {
      await this.outbox.enqueueOrganizationEmail(tx, organizationId, {
        template: 'registration_confirmed',
        recipient: buyer.email,
        data,
        secrets: {
          orderToken: view.publicToken,
          checkins: JSON.stringify(
            view.items.map((i) => ({ code: i.registrationCode, token: i.checkinToken })),
          ),
        },
      });
    } else {
      await this.outbox.enqueueOrganizationEmail(tx, organizationId, {
        template: 'order_created',
        recipient: buyer.email,
        data,
        secrets: { orderToken: view.publicToken },
      });
    }
  }
}
