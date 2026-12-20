import { Injectable } from '@nestjs/common';
import { uuidv7 } from '@crm/shared-types';
import { FIELD_FACT_PREFIX, factsUsed } from '@crm/sport-engine';
import type { CreateFormFieldRequest, FormFieldResponse, UpdateFormFieldRequest } from '@crm/validation';
import type { Prisma } from '@prisma/client';
import type { ActorContext } from '../../common/access/actor';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { TenantDb } from '../../database/tenant-db';
import type { RequestMeta } from '../identity/request-context';
import {
  asJson,
  assertStructureValid,
  divisionInclude,
  loadEvent,
  rule,
  storedRule,
  storedRuleOrTeam,
  storedTeam,
  toFormFieldResponse,
  type DivisionRow,
} from './structure-store';

type Tx = Prisma.TransactionClient;

/** Chaves `field.*` que a estrutura atual da divisão usa em regras. */
function fieldKeysUsed(d: DivisionRow): Set<string> {
  const facts = new Set<string>();
  const v = d.currentVersion!;
  const eligibility = storedRule(v.eligibility);
  if (eligibility) factsUsed(eligibility, facts);
  const team = storedTeam(v.teamConfig);
  if (team?.memberRule) factsUsed(team.memberRule, facts);
  if (team?.teamRule) factsUsed(team.teamRule, facts);
  for (const c of d.categories) {
    const r = storedRuleOrTeam(c.currentVersion!.eligibility);
    if (r) factsUsed(r, facts);
  }
  return new Set(
    [...facts].filter((f) => f.startsWith(FIELD_FACT_PREFIX)).map((f) => f.slice(FIELD_FACT_PREFIX.length)),
  );
}

/**
 * Campos personalizados (PRD RF21, S3-06): cada campo declara classe de dado e finalidade (LGPD). Dado de saúde
 * nunca entra em regra (o schema, o motor e o banco recusam). Chave e tipo não mudam depois de criados.
 */
@Injectable()
export class FormFieldsService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  async list(eventId: string): Promise<FormFieldResponse[]> {
    const tx = this.db.client();
    await loadEvent(tx, eventId);
    const rows = await tx.formField.findMany({
      where: { eventId, archivedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toFormFieldResponse);
  }

  async create(
    actor: ActorContext,
    eventId: string,
    input: CreateFormFieldRequest,
    meta: RequestMeta,
  ): Promise<FormFieldResponse> {
    const tx = this.db.client();
    await loadEvent(tx, eventId, { forEdit: true });
    if (input.divisionId) {
      const division = await tx.division.findFirst({
        where: { id: input.divisionId, eventId, archivedAt: null },
      });
      if (!division) throw rule('DIVISION_UNKNOWN', 'divisionId', 'Divisão não encontrada neste evento.');
    }
    // A chave é única no evento, inclusive entre campos arquivados (respostas antigas continuam ligadas a ela).
    if (await tx.formField.findFirst({ where: { eventId, key: input.key }, select: { id: true } })) {
      throw rule('KEY_TAKEN', 'key', 'Já existe um campo com esta chave.');
    }
    const id = uuidv7();
    const row = await tx.formField.create({
      data: {
        id,
        organizationId: actor.organizationId,
        eventId,
        divisionId: input.divisionId ?? null,
        key: input.key,
        label: input.label,
        type: input.type,
        options: asJson(input.options ?? null),
        required: input.required,
        dataClass: input.dataClass,
        purpose: input.purpose,
        usableInRules: input.usableInRules,
        sortOrder: input.sortOrder ?? (await tx.formField.count({ where: { eventId, archivedAt: null } })),
      },
    });
    await this.record(
      tx,
      actor,
      'form_fields.create',
      id,
      { eventId, key: input.key, dataClass: input.dataClass },
      meta,
    );
    return toFormFieldResponse(row);
  }

  async update(
    actor: ActorContext,
    eventId: string,
    fieldId: string,
    input: UpdateFormFieldRequest,
    version: number,
    meta: RequestMeta,
  ): Promise<FormFieldResponse> {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId, { forEdit: true });
    const current = await this.load(tx, eventId, fieldId);
    const merged = {
      type: current.type,
      dataClass: input.dataClass ?? current.dataClass,
      usableInRules: input.usableInRules ?? current.usableInRules,
      options: input.options !== undefined ? input.options : (current.options as string[] | null),
    };
    if (merged.dataClass === 'HEALTH' && merged.usableInRules) {
      throw rule('HEALTH_FIELD', 'usableInRules', 'Dado de saúde não pode ser usado em regras.');
    }
    if ((merged.type === 'SELECT' || merged.type === 'MULTI_SELECT') && !merged.options?.length) {
      throw rule('OPTIONS_REQUIRED', 'options', 'Informe as opções.');
    }

    const { count } = await tx.formField.updateMany({
      where: { id: fieldId, version },
      data: {
        version: { increment: 1 },
        ...(input.label !== undefined && { label: input.label }),
        ...(input.required !== undefined && { required: input.required }),
        ...(input.dataClass !== undefined && { dataClass: input.dataClass }),
        ...(input.purpose !== undefined && { purpose: input.purpose }),
        ...(input.usableInRules !== undefined && { usableInRules: input.usableInRules }),
        ...(input.options !== undefined && { options: asJson(input.options) }),
        ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
      },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');

    // Mudar classe, uso em regras ou opções pode invalidar regras existentes: o motor confere as divisões afetadas.
    if (input.dataClass !== undefined || input.usableInRules !== undefined || input.options !== undefined) {
      for (const d of await this.divisionsUsing(tx, eventId, current.key))
        await assertStructureValid(tx, event, d.id);
    }
    await this.record(
      tx,
      actor,
      'form_fields.update',
      fieldId,
      { eventId, key: current.key, changed: Object.keys(input) },
      meta,
    );
    return toFormFieldResponse(await tx.formField.findUniqueOrThrow({ where: { id: fieldId } }));
  }

  async archive(
    actor: ActorContext,
    eventId: string,
    fieldId: string,
    version: number,
    meta: RequestMeta,
  ): Promise<void> {
    const tx = this.db.client();
    await loadEvent(tx, eventId, { forEdit: true });
    const current = await this.load(tx, eventId, fieldId);
    const using = await this.divisionsUsing(tx, eventId, current.key);
    if (using.length > 0) {
      throw rule(
        'FIELD_IN_USE',
        'fieldId',
        `O campo é usado em regras de: ${using.map((d) => d.name).join(', ')}.`,
      );
    }
    const { count } = await tx.formField.updateMany({
      where: { id: fieldId, version, archivedAt: null },
      data: { archivedAt: new Date(), version: { increment: 1 } },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');
    await this.record(tx, actor, 'form_fields.archive', fieldId, { eventId, key: current.key }, meta);
  }

  private async load(tx: Tx, eventId: string, fieldId: string) {
    const field = await tx.formField.findFirst({ where: { id: fieldId, eventId, archivedAt: null } });
    if (!field) throw new ApiError('NOT_FOUND');
    return field;
  }

  private async divisionsUsing(tx: Tx, eventId: string, key: string): Promise<DivisionRow[]> {
    const divisions = await tx.division.findMany({
      where: { eventId, archivedAt: null },
      include: divisionInclude,
    });
    return divisions.filter((d) => fieldKeysUsed(d).has(key));
  }

  private record(
    tx: Tx,
    actor: ActorContext,
    action: string,
    fieldId: string,
    metadata: Record<string, unknown>,
    meta: RequestMeta,
  ): Promise<void> {
    return this.audit.record(tx, {
      organizationId: actor.organizationId,
      action,
      actorType: 'USER',
      actorId: actor.userId,
      entityType: 'form_field',
      entityId: fieldId,
      metadata,
      ip: meta.ip,
      requestId: meta.requestId,
    });
  }
}
