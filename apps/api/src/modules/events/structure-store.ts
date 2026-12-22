import { fromDbCents, uuidv7 } from '@crm/shared-types';
import {
  ruleSchema,
  teamRuleSchema,
  verifyDivision,
  type FieldInfo,
  type Rule,
  type StructureReport,
  type TeamRule,
} from '@crm/sport-engine';
import type { CategoryResponse, DivisionResponse, FormFieldResponse } from '@crm/validation';
import { Prisma } from '@prisma/client';
import { ApiError } from '../../common/errors/api-error';
import { syncInventory } from '../pricing/inventory';

/**
 * Leitura, escrita versionada e verificação da estrutura de um evento (SPORTS-ENGINE §5.3, §7). Tudo recebe a
 * transação com o contexto da organização: a RLS isola, e o evento é sempre conferido antes.
 */

type Tx = Prisma.TransactionClient;

export const categoryInclude = { currentVersion: true } satisfies Prisma.CategoryInclude;
export const divisionInclude = {
  currentVersion: true,
  categories: {
    where: { archivedAt: null },
    include: categoryInclude,
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  },
} satisfies Prisma.DivisionInclude;

export type CategoryRow = Prisma.CategoryGetPayload<{ include: typeof categoryInclude }>;
export type DivisionRow = Prisma.DivisionGetPayload<{ include: typeof divisionInclude }>;

export const rule = (code: string, path: string, message: string) =>
  new ApiError('BUSINESS_RULE', message, [{ path, code, message }]);

/** Estados em que a estrutura ainda pode mudar (PRD RF12): encerrado, cancelado ou arquivado é só leitura. */
const EDITABLE = new Set(['DRAFT', 'PUBLISHED', 'IN_PROGRESS']);

export async function loadEvent(tx: Tx, eventId: string, opts: { forEdit?: boolean } = {}) {
  const event = await tx.event.findUnique({ where: { id: eventId }, include: { sport: true } });
  if (!event) throw new ApiError('NOT_FOUND');
  if (opts.forEdit && !EDITABLE.has(event.status)) {
    throw rule('EVENT_LOCKED', 'eventId', 'Evento encerrado, cancelado ou arquivado não pode ser alterado.');
  }
  return event;
}

export async function loadDivision(tx: Tx, eventId: string, divisionId: string): Promise<DivisionRow> {
  const division = await tx.division.findFirst({
    where: { id: divisionId, eventId, archivedAt: null },
    include: divisionInclude,
  });
  if (!division || !division.currentVersion) throw new ApiError('NOT_FOUND');
  return division;
}

export async function loadCategory(tx: Tx, divisionId: string, categoryId: string): Promise<CategoryRow> {
  const category = await tx.category.findFirst({
    where: { id: categoryId, divisionId, archivedAt: null },
    include: categoryInclude,
  });
  if (!category || !category.currentVersion) throw new ApiError('NOT_FOUND');
  return category;
}

const asJson = (value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull =>
  value === null || value === undefined ? Prisma.DbNull : (value as Prisma.InputJsonValue);
export { asJson };

/** Regra gravada → regra tipada. Gravamos só regras validadas; se uma linha antiga não confere, falha alto. */
export function storedRule(value: Prisma.JsonValue | null): Rule | null {
  return value === null ? null : ruleSchema.parse(value);
}
export function storedRuleOrTeam(value: Prisma.JsonValue | null): Rule | TeamRule | null {
  if (value === null) return null;
  const asRule = ruleSchema.safeParse(value);
  return asRule.success ? asRule.data : teamRuleSchema.parse(value);
}

interface StoredTeamConfig {
  minMembers: number;
  maxMembers: number;
  memberRule?: Rule;
  teamRule?: TeamRule;
  staffRoles: string[];
  membersDeadline?: string;
}
export const storedTeam = (value: Prisma.JsonValue | null) => value as unknown as StoredTeamConfig | null;

export const civil = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export function toCategoryResponse(row: CategoryRow): CategoryResponse {
  const v = row.currentVersion!;
  return {
    id: row.id,
    kind: row.kind,
    group: row.classificationGroup,
    name: row.name,
    sortOrder: row.sortOrder,
    version: row.version,
    currentVersion: {
      id: v.id,
      version: v.version,
      eligibility: v.eligibility,
      capacity: v.capacity,
      priceOverride: v.priceOverrideCents === null ? null : fromDbCents(v.priceOverrideCents),
    },
  };
}

export function toDivisionResponse(row: DivisionRow): DivisionResponse {
  const v = row.currentVersion!;
  return {
    id: row.id,
    name: row.name,
    entryType: row.entryType,
    sortOrder: row.sortOrder,
    capacity: row.capacity,
    version: row.version,
    currentVersion: {
      id: v.id,
      version: v.version,
      ageReference: v.ageReference,
      ageReferenceDate: civil(v.ageReferenceDate),
      eligibility: v.eligibility,
      team: v.teamConfig,
    },
    categories: row.categories.map(toCategoryResponse),
  };
}

export type FormFieldRow = Prisma.FormFieldGetPayload<object>;

export function toFormFieldResponse(row: FormFieldRow): FormFieldResponse {
  return {
    id: row.id,
    key: row.key,
    label: row.label,
    type: row.type,
    options: (row.options as string[] | null) ?? null,
    required: row.required,
    dataClass: row.dataClass,
    purpose: row.purpose,
    usableInRules: row.usableInRules,
    divisionId: row.divisionId,
    sortOrder: row.sortOrder,
    version: row.version,
  };
}

export const fieldInfo = (f: FormFieldRow): FieldInfo => ({
  key: f.key,
  label: f.label,
  type: f.type,
  dataClass: f.dataClass,
  usableInRules: f.usableInRules,
  options: (f.options as string[] | null) ?? null,
});

/** Campos que valem para a divisão: os do evento inteiro e os dela. */
export async function fieldsFor(tx: Tx, eventId: string, divisionId: string | null): Promise<FormFieldRow[]> {
  return tx.formField.findMany({
    where: { eventId, archivedAt: null, OR: [{ divisionId: null }, ...(divisionId ? [{ divisionId }] : [])] },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
}

/** Relatório do motor para a divisão como está gravada (dentro da transação, já com as mudanças). */
export async function reportFor(
  tx: Tx,
  event: { id: string; sportSexValues: string[] },
  division: DivisionRow,
): Promise<StructureReport> {
  const v = division.currentVersion!;
  const team = storedTeam(v.teamConfig);
  const fields = await fieldsFor(tx, event.id, division.id);
  return verifyDivision({
    name: division.name,
    entryType: division.entryType,
    eligibility: storedRule(v.eligibility),
    memberRule: team?.memberRule ?? null,
    teamRule: team?.teamRule ?? null,
    capacity: division.capacity,
    sportSexValues: event.sportSexValues,
    fields: fields.map(fieldInfo),
    categories: division.categories.map((c) => ({
      ref: c.id,
      name: c.name,
      kind: c.kind,
      group: c.classificationGroup,
      eligibility: storedRuleOrTeam(c.currentVersion!.eligibility),
      capacity: c.currentVersion!.capacity,
    })),
  });
}

/** Recarrega a divisão e recusa salvar se o motor bloquear (a transação inteira é desfeita). */
export async function assertStructureValid(
  tx: Tx,
  event: { id: string; sportSexValues: string[] },
  divisionId: string,
): Promise<DivisionRow> {
  const division = await loadDivision(tx, event.id, divisionId);
  const report = await reportFor(tx, event, division);
  const blocking = report.issues.filter((i) => i.severity === 'BLOCK');
  if (blocking.length > 0) {
    throw new ApiError(
      'BUSINESS_RULE',
      'A estrutura tem problemas que impedem salvar.',
      blocking.map((i) => ({ path: 'structure', code: i.code, message: i.message })),
    );
  }
  // Toda mudança de estrutura passa aqui: as linhas de inventário acompanham divisões, categorias e vagas.
  await syncInventory(tx, event.id);
  return division;
}

/** A versão já foi usada por alguma inscrição? Então é imutável (§7; o banco também garante). */
export async function divisionVersionInUse(tx: Tx, versionId: string): Promise<boolean> {
  return (await tx.registration.count({ where: { divisionVersionId: versionId }, take: 1 })) > 0;
}
export async function categoryVersionInUse(tx: Tx, versionId: string): Promise<boolean> {
  return (await tx.registrationCategory.count({ where: { categoryVersionId: versionId }, take: 1 })) > 0;
}

export interface NewDivision {
  name: string;
  entryType: 'INDIVIDUAL' | 'TEAM';
  ageReference: 'EVENT_DATE' | 'YEAR_END' | 'FIXED_DATE';
  ageReferenceDate?: string | null;
  eligibility?: Rule | null;
  team?: object | null;
  capacity?: number | null;
  sortOrder?: number;
}

export interface NewCategory {
  kind: 'ENTRY' | 'CLASSIFICATION';
  group?: string | null;
  name: string;
  eligibility?: Rule | TeamRule | null;
  capacity?: number | null;
  priceOverrideCents?: number | null;
  sortOrder?: number;
}

async function assertNameFree(
  tx: Tx,
  scope: { kind: 'division'; eventId: string } | { kind: 'category'; divisionId: string },
  name: string,
  exceptId?: string,
): Promise<void> {
  const where = {
    archivedAt: null,
    name: { equals: name, mode: 'insensitive' as const },
    NOT: exceptId ? { id: exceptId } : undefined,
  };
  const taken =
    scope.kind === 'division'
      ? await tx.division.findFirst({ where: { ...where, eventId: scope.eventId }, select: { id: true } })
      : await tx.category.findFirst({
          where: { ...where, divisionId: scope.divisionId },
          select: { id: true },
        });
  if (taken)
    throw rule(
      'NAME_TAKEN',
      'name',
      `Já existe ${scope.kind === 'division' ? 'uma divisão' : 'uma categoria'} com este nome.`,
    );
}
export { assertNameFree };

export async function createDivision(
  tx: Tx,
  event: { id: string; organizationId: string },
  input: NewDivision,
): Promise<string> {
  await assertNameFree(tx, { kind: 'division', eventId: event.id }, input.name);
  const divisionId = uuidv7();
  const versionId = uuidv7();
  const sortOrder =
    input.sortOrder ?? (await tx.division.count({ where: { eventId: event.id, archivedAt: null } }));
  await tx.division.create({
    data: {
      id: divisionId,
      organizationId: event.organizationId,
      eventId: event.id,
      name: input.name,
      entryType: input.entryType,
      capacity: input.capacity ?? null,
      sortOrder,
    },
  });
  await tx.divisionVersion.create({
    data: {
      id: versionId,
      organizationId: event.organizationId,
      divisionId,
      version: 1,
      eligibility: asJson(input.eligibility),
      teamConfig: asJson(input.team),
      ageReference: input.ageReference,
      ageReferenceDate: input.ageReferenceDate ? new Date(`${input.ageReferenceDate}T00:00:00Z`) : null,
    },
  });
  await tx.division.update({ where: { id: divisionId }, data: { currentVersionId: versionId } });
  return divisionId;
}

export async function createCategory(
  tx: Tx,
  division: { id: string; organizationId: string },
  input: NewCategory,
  sortOrder?: number,
): Promise<string> {
  await assertNameFree(tx, { kind: 'category', divisionId: division.id }, input.name);
  const categoryId = uuidv7();
  const versionId = uuidv7();
  await tx.category.create({
    data: {
      id: categoryId,
      organizationId: division.organizationId,
      divisionId: division.id,
      kind: input.kind,
      classificationGroup: input.kind === 'CLASSIFICATION' ? (input.group ?? null) : null,
      name: input.name,
      sortOrder:
        input.sortOrder ??
        sortOrder ??
        (await tx.category.count({ where: { divisionId: division.id, archivedAt: null } })),
    },
  });
  await tx.categoryVersion.create({
    data: {
      id: versionId,
      organizationId: division.organizationId,
      categoryId,
      version: 1,
      eligibility: asJson(input.eligibility),
      capacity: input.capacity ?? null,
      priceOverrideCents: input.kind === 'ENTRY' ? (input.priceOverrideCents ?? null) : null,
    },
  });
  await tx.category.update({ where: { id: categoryId }, data: { currentVersionId: versionId } });
  return categoryId;
}
