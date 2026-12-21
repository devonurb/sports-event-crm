import { Injectable } from '@nestjs/common';
import {
  assessProfile,
  evaluationContext,
  expandGenerator,
  type Rule,
  type TeamRule,
} from '@crm/sport-engine';
import type {
  CategoryResponse,
  CreateCategoryRequest,
  CreateDivisionRequest,
  DivisionResponse,
  GenerateCategoriesRequest,
  StructureCheckResponse,
  TestProfileRequest,
  TestProfileResponse,
  UpdateCategoryRequest,
  UpdateDivisionRequest,
} from '@crm/validation';
import type { Prisma } from '@prisma/client';
import { uuidv7 } from '@crm/shared-types';
import type { ActorContext } from '../../common/access/actor';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { TenantDb } from '../../database/tenant-db';
import type { RequestMeta } from '../identity/request-context';
import {
  asJson,
  assertNameFree,
  assertStructureValid,
  categoryVersionInUse,
  createCategory,
  createDivision,
  divisionInclude,
  divisionVersionInUse,
  fieldInfo,
  fieldsFor,
  loadCategory,
  loadDivision,
  loadEvent,
  reportFor,
  rule,
  storedRule,
  storedRuleOrTeam,
  storedTeam,
  toCategoryResponse,
  toDivisionResponse,
} from './structure-store';

type Tx = Prisma.TransactionClient;
const civil = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * Divisões e categorias com versões imutáveis (SPORTS-ENGINE §7, S3-05): enquanto nenhuma inscrição usa a versão
 * atual, a edição é feita nela; depois, nasce a versão seguinte e as inscrições antigas ficam na delas.
 * Toda gravação passa pelo motor de verificação antes de confirmar (S3-02).
 */
@Injectable()
export class StructureService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  // Divisões.

  async listDivisions(eventId: string): Promise<DivisionResponse[]> {
    const tx = this.db.client();
    await loadEvent(tx, eventId);
    const rows = await tx.division.findMany({
      where: { eventId, archivedAt: null },
      include: divisionInclude,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toDivisionResponse);
  }

  async getDivision(eventId: string, divisionId: string): Promise<DivisionResponse> {
    const tx = this.db.client();
    await loadEvent(tx, eventId);
    return toDivisionResponse(await loadDivision(tx, eventId, divisionId));
  }

  async createDivision(
    actor: ActorContext,
    eventId: string,
    input: CreateDivisionRequest,
    meta: RequestMeta,
  ): Promise<DivisionResponse> {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId, { forEdit: true });
    const divisionId = await createDivision(tx, event, {
      name: input.name,
      entryType: input.entryType,
      ageReference: input.ageReference,
      ageReferenceDate: input.ageReference === 'FIXED_DATE' ? input.ageReferenceDate : null,
      eligibility: input.eligibility ?? null,
      team: input.team ?? null,
      capacity: input.capacity ?? null,
      sortOrder: input.sortOrder,
    });
    const division = await assertStructureValid(tx, event, divisionId);
    await this.record(
      tx,
      actor,
      'divisions.create',
      'division',
      divisionId,
      { eventId, name: input.name },
      meta,
    );
    return toDivisionResponse(division);
  }

  async updateDivision(
    actor: ActorContext,
    eventId: string,
    divisionId: string,
    input: UpdateDivisionRequest,
    version: number,
    meta: RequestMeta,
  ): Promise<DivisionResponse> {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId, { forEdit: true });
    const current = await loadDivision(tx, eventId, divisionId);
    if (current.version !== version) throw new ApiError('PRECONDITION_FAILED');
    const v = current.currentVersion!;

    if (input.name !== undefined && input.name.toLowerCase() !== current.name.toLowerCase()) {
      await assertNameFree(tx, { kind: 'division', eventId }, input.name, divisionId);
    }
    const ageReference = input.ageReference ?? v.ageReference;
    const ageReferenceDate =
      ageReference !== 'FIXED_DATE'
        ? null
        : input.ageReferenceDate !== undefined
          ? input.ageReferenceDate
          : civil(v.ageReferenceDate);
    if (ageReference === 'FIXED_DATE' && !ageReferenceDate) {
      throw rule('AGE_REFERENCE_DATE_REQUIRED', 'ageReferenceDate', 'Informe a data de referência da idade.');
    }
    const team = input.team !== undefined ? input.team : v.teamConfig;
    if (current.entryType === 'TEAM' && !team)
      throw rule('TEAM_REQUIRED', 'team', 'Divisão de equipe precisa da configuração da equipe.');
    if (current.entryType === 'INDIVIDUAL' && team)
      throw rule('TEAM_NOT_ALLOWED', 'team', 'Só divisões de equipe têm configuração de equipe.');

    const versionChanged =
      input.ageReference !== undefined ||
      input.ageReferenceDate !== undefined ||
      input.eligibility !== undefined ||
      input.team !== undefined;
    let newVersion: number | null = null;
    if (versionChanged) {
      const values = {
        eligibility: asJson(input.eligibility !== undefined ? input.eligibility : v.eligibility),
        teamConfig: asJson(team),
        ageReference,
        ageReferenceDate: ageReferenceDate ? new Date(`${ageReferenceDate}T00:00:00Z`) : null,
      };
      if (await divisionVersionInUse(tx, v.id)) {
        const id = uuidv7();
        newVersion = v.version + 1;
        await tx.divisionVersion.create({
          data: { id, organizationId: actor.organizationId, divisionId, version: newVersion, ...values },
        });
        await tx.division.update({ where: { id: divisionId }, data: { currentVersionId: id } });
      } else {
        await tx.divisionVersion.update({ where: { id: v.id }, data: values });
      }
    }

    const { count } = await tx.division.updateMany({
      where: { id: divisionId, version },
      data: {
        version: { increment: 1 },
        ...(input.name !== undefined && { name: input.name }),
        ...(input.capacity !== undefined && { capacity: input.capacity }),
        ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
      },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');

    const division = await assertStructureValid(tx, event, divisionId);
    await this.record(
      tx,
      actor,
      'divisions.update',
      'division',
      divisionId,
      {
        eventId,
        changed: Object.keys(input),
        newVersion,
      },
      meta,
    );
    return toDivisionResponse(division);
  }

  async archiveDivision(
    actor: ActorContext,
    eventId: string,
    divisionId: string,
    version: number,
    meta: RequestMeta,
  ) {
    const tx = this.db.client();
    await loadEvent(tx, eventId, { forEdit: true });
    await loadDivision(tx, eventId, divisionId);
    if ((await tx.registration.count({ where: { divisionId }, take: 1 })) > 0) {
      throw rule('DIVISION_IN_USE', 'divisionId', 'A divisão já tem inscrições e não pode ser removida.');
    }
    const { count } = await tx.division.updateMany({
      where: { id: divisionId, version, archivedAt: null },
      data: { archivedAt: new Date(), version: { increment: 1 } },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');
    await this.record(tx, actor, 'divisions.archive', 'division', divisionId, { eventId }, meta);
  }

  // Categorias.

  async createCategory(
    actor: ActorContext,
    eventId: string,
    divisionId: string,
    input: CreateCategoryRequest,
    meta: RequestMeta,
  ): Promise<CategoryResponse> {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId, { forEdit: true });
    const division = await loadDivision(tx, eventId, divisionId);
    const categoryId = await createCategory(tx, division, {
      kind: input.kind,
      group: input.group ?? null,
      name: input.name,
      eligibility: input.eligibility ?? null,
      capacity: input.capacity ?? null,
      priceOverrideCents: input.priceOverride ? input.priceOverride.amount : null,
      sortOrder: input.sortOrder,
    });
    const saved = await assertStructureValid(tx, event, divisionId);
    await this.record(
      tx,
      actor,
      'categories.create',
      'category',
      categoryId,
      { eventId, divisionId, name: input.name },
      meta,
    );
    return toCategoryResponse(saved.categories.find((c) => c.id === categoryId)!);
  }

  async updateCategory(
    actor: ActorContext,
    eventId: string,
    divisionId: string,
    categoryId: string,
    input: UpdateCategoryRequest,
    version: number,
    meta: RequestMeta,
  ): Promise<CategoryResponse> {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId, { forEdit: true });
    await loadDivision(tx, eventId, divisionId);
    const current = await loadCategory(tx, divisionId, categoryId);
    if (current.version !== version) throw new ApiError('PRECONDITION_FAILED');
    const v = current.currentVersion!;
    const inUse = await categoryVersionInUse(tx, v.id);

    if (input.name !== undefined && input.name.toLowerCase() !== current.name.toLowerCase()) {
      await assertNameFree(tx, { kind: 'category', divisionId }, input.name, categoryId);
    }
    if (input.group !== undefined) {
      if (current.kind === 'ENTRY' && input.group)
        throw rule('GROUP_NOT_ALLOWED', 'group', 'Grupo só vale para categorias de classificação.');
      if (current.kind === 'CLASSIFICATION' && !input.group)
        throw rule('GROUP_REQUIRED', 'group', 'Categoria de classificação precisa de um grupo.');
      // O grupo é da categoria, não da versão: vale qualquer versão já usada.
      const everUsed =
        (await tx.registrationCategory.count({ where: { categoryVersion: { categoryId } }, take: 1 })) > 0;
      if (everUsed && input.group !== current.classificationGroup) {
        throw rule('CATEGORY_IN_USE', 'group', 'A categoria já tem inscrições: o grupo não pode mudar.');
      }
    }

    if (input.priceOverride && current.kind !== 'ENTRY') {
      throw rule('PRICE_NOT_ALLOWED', 'priceOverride', 'Só categoria de inscrição tem preço próprio.');
    }
    let newVersion: number | null = null;
    if (
      input.eligibility !== undefined ||
      input.capacity !== undefined ||
      input.priceOverride !== undefined
    ) {
      const values = {
        eligibility: asJson(input.eligibility !== undefined ? input.eligibility : v.eligibility),
        capacity: input.capacity !== undefined ? input.capacity : v.capacity,
        priceOverrideCents:
          input.priceOverride !== undefined
            ? input.priceOverride === null
              ? null
              : BigInt(input.priceOverride.amount)
            : v.priceOverrideCents,
      };
      if (inUse) {
        const id = uuidv7();
        newVersion = v.version + 1;
        await tx.categoryVersion.create({
          data: { id, organizationId: actor.organizationId, categoryId, version: newVersion, ...values },
        });
        await tx.category.update({ where: { id: categoryId }, data: { currentVersionId: id } });
      } else {
        await tx.categoryVersion.update({ where: { id: v.id }, data: values });
      }
    }

    const { count } = await tx.category.updateMany({
      where: { id: categoryId, version },
      data: {
        version: { increment: 1 },
        ...(input.name !== undefined && { name: input.name }),
        ...(input.group !== undefined &&
          current.kind === 'CLASSIFICATION' && { classificationGroup: input.group }),
        ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
      },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');

    const saved = await assertStructureValid(tx, event, divisionId);
    await this.record(
      tx,
      actor,
      'categories.update',
      'category',
      categoryId,
      {
        eventId,
        divisionId,
        changed: Object.keys(input),
        newVersion,
      },
      meta,
    );
    return toCategoryResponse(saved.categories.find((c) => c.id === categoryId)!);
  }

  async archiveCategory(
    actor: ActorContext,
    eventId: string,
    divisionId: string,
    categoryId: string,
    version: number,
    meta: RequestMeta,
  ) {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId, { forEdit: true });
    await loadDivision(tx, eventId, divisionId);
    await loadCategory(tx, divisionId, categoryId);
    const used = await tx.registrationCategory.count({ where: { categoryVersion: { categoryId } }, take: 1 });
    if (used > 0)
      throw rule('CATEGORY_IN_USE', 'categoryId', 'A categoria já tem inscrições e não pode ser removida.');
    const { count } = await tx.category.updateMany({
      where: { id: categoryId, version, archivedAt: null },
      data: { archivedAt: new Date(), version: { increment: 1 } },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');
    // Remover uma categoria pode abrir um buraco (aviso), nunca um bloqueio novo; conferimos mesmo assim.
    await assertStructureValid(tx, event, divisionId);
    await this.record(tx, actor, 'categories.archive', 'category', categoryId, { eventId, divisionId }, meta);
  }

  /** Gerador de faixas (S3-03): prévia, ou grava as categorias se `commit`. */
  async generate(
    actor: ActorContext,
    eventId: string,
    divisionId: string,
    input: GenerateCategoriesRequest,
    meta: RequestMeta,
  ) {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId, { forEdit: input.commit });
    const division = await loadDivision(tx, eventId, divisionId);
    const generated = expandGenerator(input.generator);
    if (input.commit) {
      const base = division.categories.length;
      for (const [i, c] of generated.entries()) {
        await createCategory(tx, division, { ...c, capacity: null }, base + i);
      }
      await assertStructureValid(tx, event, divisionId);
      await this.record(
        tx,
        actor,
        'categories.generate',
        'division',
        divisionId,
        {
          eventId,
          generator: input.generator.type,
          count: generated.length,
        },
        meta,
      );
    }
    return {
      categories: generated.map((c) => ({
        kind: 'CLASSIFICATION' as const,
        group: c.group,
        name: c.name,
        eligibility: c.eligibility,
      })),
      committed: input.commit,
    };
  }

  // Verificação e "testar perfil".

  async check(eventId: string): Promise<StructureCheckResponse> {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId);
    const divisions = await this.divisions(tx, eventId);
    const result = [];
    for (const d of divisions) {
      const report = await reportFor(tx, event, d);
      result.push({
        id: d.id,
        name: d.name,
        blocking: report.blocking,
        issues: report.issues.map(({ severity, code, message, categories }) => ({
          severity,
          code,
          message,
          ...(categories && { categories }),
        })),
      });
    }
    return { blocking: result.some((d) => d.blocking), divisions: result };
  }

  /** Onde um perfil cairia (PRD RF22): nada é gravado, e o perfil não sai do log de auditoria. */
  async testProfile(eventId: string, input: TestProfileRequest): Promise<TestProfileResponse> {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId);
    const divisions = await this.divisions(tx, eventId);
    const fields = await fieldsFor(tx, eventId, null);
    const divisionFields = await tx.formField.findMany({
      where: { eventId, archivedAt: null, divisionId: { not: null } },
    });
    const ctx = evaluationContext([...fields, ...divisionFields].map(fieldInfo));
    const assessed = assessProfile(
      {
        birthDate: input.birthDate ?? null,
        sportSex: input.sportSex ?? null,
        nationality: input.nationality ?? null,
        isPcd: input.isPcd ?? null,
        fields: input.fields ?? {},
      },
      divisions.map((d) => {
        const v = d.currentVersion!;
        return {
          id: d.id,
          name: d.name,
          entryType: d.entryType,
          ageReference: v.ageReference,
          ageReferenceDate: civil(v.ageReferenceDate),
          eligibility: storedRule(v.eligibility),
          memberRule: (storedTeam(v.teamConfig)?.memberRule as Rule | undefined) ?? null,
          categories: d.categories.map((c) => ({
            id: c.id,
            name: c.name,
            kind: c.kind,
            group: c.classificationGroup,
            eligibility: storedRuleOrTeam(c.currentVersion!.eligibility) as Rule | TeamRule | null,
          })),
        };
      }),
      { startsAt: event.startsAt, timezone: event.timezone },
      ctx,
    );
    return assessed.map(({ id, name, eligible, reasons, referenceDate, categories }) => ({
      id,
      name,
      eligible,
      reasons,
      referenceDate,
      categories,
    }));
  }

  private divisions(tx: Tx, eventId: string) {
    return tx.division.findMany({
      where: { eventId, archivedAt: null },
      include: divisionInclude,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  private record(
    tx: Tx,
    actor: ActorContext,
    action: string,
    entityType: string,
    entityId: string,
    metadata: Record<string, unknown>,
    meta: RequestMeta,
  ): Promise<void> {
    return this.audit.record(tx, {
      organizationId: actor.organizationId,
      action,
      actorType: 'USER',
      actorId: actor.userId,
      entityType,
      entityId,
      metadata,
      ip: meta.ip,
      requestId: meta.requestId,
    });
  }
}
