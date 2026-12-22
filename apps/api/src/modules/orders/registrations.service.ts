import { Injectable } from '@nestjs/common';
import { fromDbCents, isValidCpf, normalizeDocument, uuidv7 } from '@crm/shared-types';
import { ageOn, civilDateIn } from '@crm/sport-engine';
import type { ParticipantExportRequest, RegistrationListItem, RegistrationListQuery } from '@crm/validation';
import type { Prisma } from '@prisma/client';
import { actorCan, type ActorContext } from '../../common/access/actor';
import { AuditService } from '../../common/audit/audit.service';
import { Paginated } from '../../common/http/envelope.interceptor';
import { ApiError } from '../../common/errors/api-error';
import { TenantDb } from '../../database/tenant-db';
import type { RequestMeta } from '../identity/request-context';
import { civil } from '../events/structure-store';
import { DataKeyService } from '../organizations/data-keys.service';
import { DocumentHasher } from '../organizations/document-hasher';
import { csvCell } from './csv';
import { maskDocument } from './order-rules';
import { PARTICIPANT_DOCUMENT_COLUMN } from './orders.service';

type Tx = Prisma.TransactionClient;

const include = {
  division: { select: { id: true, name: true } },
  categories: {
    where: { supersededAt: null },
    include: { categoryVersion: { include: { category: { select: { name: true, kind: true } } } } },
  },
  holders: {
    where: { removedAt: null },
    orderBy: { addedAt: 'asc' },
    include: { participant: true },
  },
  answers: { include: { formField: { select: { key: true, dataClass: true } } } },
  orderItem: { include: { order: { select: { status: true } } } },
} satisfies Prisma.RegistrationInclude;

type Row = Prisma.RegistrationGetPayload<{ include: typeof include }>;

/** Projeções que o ator tem neste evento (RBAC §5). */
interface Projections {
  contact: boolean;
  document: boolean;
  personal: boolean;
  sensitive: boolean;
  financial: boolean;
}

function projectionsOf(actor: ActorContext, eventId: string): Projections {
  const contact = actorCan(actor, 'participants.read_contact', eventId);
  return {
    contact,
    document: actorCan(actor, 'participants.read_document', eventId),
    personal: contact,
    sensitive: actorCan(actor, 'participants.read_sensitive', eventId),
    financial: actorCan(actor, 'orders.read', eventId),
  };
}

/** Coluna de exportação → projeção exigida (RBAC §5: só colunas das projeções que o usuário possui). */
const COLUMN_NEEDS: Record<ParticipantExportRequest['columns'][number], keyof Projections | null> = {
  code: null,
  status: null,
  division: null,
  category: null,
  teamName: null,
  role: null,
  fullName: null,
  birthDate: 'personal',
  sportSex: 'personal',
  email: 'contact',
  phone: 'contact',
  document: null, // mascarado sem a permissão
  answers: 'personal',
};

const COLUMN_LABELS: Record<ParticipantExportRequest['columns'][number], string> = {
  code: 'Inscrição',
  status: 'Situação',
  division: 'Divisão',
  category: 'Categoria',
  teamName: 'Equipe',
  role: 'Papel',
  fullName: 'Nome',
  birthDate: 'Nascimento',
  sportSex: 'Sexo esportivo',
  email: 'E-mail',
  phone: 'Telefone',
  document: 'Documento',
  answers: 'Respostas',
};

const STATUS_LABELS: Record<string, string> = {
  PENDING: 'Aguardando pagamento',
  CONFIRMED: 'Confirmada',
  EXPIRED: 'Expirada',
  WAITLISTED: 'Lista de espera',
  CANCELLED: 'Cancelada',
  REFUND_PENDING: 'Reembolso pendente',
  REFUNDED: 'Reembolsada',
  TRANSFERRED: 'Transferida',
};
const ROLE_LABELS: Record<string, string> = {
  ATHLETE: 'Atleta',
  CAPTAIN: 'Capitão',
  STAFF: 'Comissão técnica',
};

const MAX_EXPORT_ROWS = 50_000;

/**
 * Lista de inscrições do painel e exportação de participantes (S5-08; RBAC §5). A resposta é montada por
 * projeção: contato, documento completo, dados pessoais e valores só com a permissão correspondente. Listas
 * nunca trazem respostas `SENSITIVE` nem `HEALTH`; a exportação nunca traz `HEALTH`.
 */
@Injectable()
export class RegistrationsService {
  constructor(
    private readonly db: TenantDb,
    private readonly keys: DataKeyService,
    private readonly hasher: DocumentHasher,
    private readonly audit: AuditService,
  ) {}

  async list(
    actor: ActorContext,
    eventId: string,
    query: RegistrationListQuery,
  ): Promise<Paginated<RegistrationListItem>> {
    const tx = this.db.client();
    const event = await tx.event.findUnique({ where: { id: eventId }, select: { id: true, timezone: true } });
    if (!event) throw new ApiError('NOT_FOUND');
    const where = await this.where(tx, eventId, query);
    const rows = await tx.registration.findMany({
      where: { ...where, ...(query.cursor && { id: { lt: decodeCursor(query.cursor) } }) },
      include,
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const projections = projectionsOf(actor, eventId);
    const decrypt = await this.decrypter(tx, actor.organizationId);
    const today = civilDateIn(new Date(), event.timezone);
    return new Paginated(
      page.map((r) => this.toItem(r, projections, decrypt, today)),
      rows.length > query.limit ? encodeCursor(page.at(-1)!.id) : null,
    );
  }

  async export(
    actor: ActorContext,
    eventId: string,
    input: ParticipantExportRequest,
    meta: RequestMeta,
  ): Promise<{ filename: string; csv: string; rowCount: number }> {
    const tx = this.db.client();
    const event = await tx.event.findUnique({ where: { id: eventId }, select: { id: true, slug: true } });
    if (!event) throw new ApiError('NOT_FOUND');
    const projections = projectionsOf(actor, eventId);
    const denied = input.columns.filter((c) => {
      const need = COLUMN_NEEDS[c];
      return need !== null && !projections[need];
    });
    if (denied.length > 0) {
      throw new ApiError(
        'FORBIDDEN',
        'Você não tem permissão para exportar algumas colunas.',
        denied.map((c) => ({
          path: 'columns',
          code: 'COLUMN_NOT_ALLOWED',
          message: `Sem permissão para a coluna ${COLUMN_LABELS[c]}.`,
        })),
      );
    }
    const rows = await tx.registration.findMany({
      where: {
        eventId,
        status: { in: input.status },
        ...(input.divisionId && { divisionId: input.divisionId }),
      },
      include,
      orderBy: { code: 'asc' },
      take: MAX_EXPORT_ROWS + 1,
    });
    if (rows.length > MAX_EXPORT_ROWS) {
      throw new ApiError('BUSINESS_RULE', `Mais de ${MAX_EXPORT_ROWS} inscrições: filtre por divisão.`);
    }
    const decrypt = await this.decrypter(tx, actor.organizationId);
    const answerClasses = new Set(['COMMON', ...(projections.sensitive ? ['SENSITIVE'] : [])]);

    const lines = [input.columns.map((c) => csvCell(COLUMN_LABELS[c])).join(';')];
    let rowCount = 0;
    for (const r of rows) {
      const category = r.categories
        .filter((c) => c.categoryVersion.category.kind === 'ENTRY')
        .map((c) => c.categoryVersion.category.name)
        .join(', ');
      for (const h of r.holders) {
        const p = h.participant;
        const answers = r.answers
          .filter(
            (a) => a.participantId === p.id && answerClasses.has(a.formField.dataClass) && a.value !== null,
          )
          .map((a) => `${a.formField.key}=${Array.isArray(a.value) ? a.value.join('|') : String(a.value)}`)
          .join(', ');
        const values: Record<ParticipantExportRequest['columns'][number], string> = {
          code: r.code,
          status: STATUS_LABELS[r.status] ?? r.status,
          division: r.division.name,
          category,
          teamName: r.teamName ?? '',
          role: ROLE_LABELS[h.role] ?? h.role,
          fullName: p.socialName ?? p.fullName,
          birthDate: civil(p.birthDate) ?? '',
          sportSex: p.sportSex ?? '',
          email: p.email ?? '',
          phone: p.phone ?? '',
          document: this.document(p, projections.document, decrypt) ?? '',
          answers,
        };
        lines.push(input.columns.map((c) => csvCell(values[c])).join(';'));
        rowCount++;
      }
    }

    const exportId = uuidv7();
    await tx.dataExport.create({
      data: {
        id: exportId,
        organizationId: actor.organizationId,
        eventId,
        kind: 'PARTICIPANTS',
        requestedById: actor.userId,
        columns: input.columns,
        filters: { status: input.status, divisionId: input.divisionId ?? null },
        rowCount,
        // Gerada e entregue na mesma resposta, sem arquivo guardado (ADR-0027).
        status: 'READY',
        expiresAt: new Date(),
      },
    });
    await this.audit.record(tx, {
      organizationId: actor.organizationId,
      action: 'participants.export',
      actorType: 'USER',
      actorId: actor.userId,
      entityType: 'event',
      entityId: eventId,
      metadata: {
        exportId,
        columns: input.columns,
        status: input.status,
        divisionId: input.divisionId ?? null,
        rowCount,
      },
      ip: meta.ip,
      requestId: meta.requestId,
    });
    // BOM para o Excel reconhecer UTF-8; separador ";" (padrão do Excel em pt-BR).
    return { filename: `inscritos-${event.slug}.csv`, csv: `\uFEFF${lines.join('\r\n')}\r\n`, rowCount };
  }

  // ---------------------------------------------------------------------------------------------------------

  private async where(
    tx: Tx,
    eventId: string,
    query: RegistrationListQuery,
  ): Promise<Prisma.RegistrationWhereInput> {
    const where: Prisma.RegistrationWhereInput = {
      eventId,
      ...(query.status && { status: query.status }),
      ...(query.divisionId && { divisionId: query.divisionId }),
    };
    const q = query.q?.trim();
    if (!q) return where;
    if (/^[A-Za-z0-9]{2,12}-\d{6,7}$/.test(q)) return { ...where, code: q.toUpperCase() };
    // CPF só por inteiro e por hash (RBAC §5: sem busca parcial por documento).
    if (/^[\d.\-\s]{11,14}$/.test(q)) {
      if (!isValidCpf(q)) return { ...where, id: { in: [] } };
      const { hash } = this.hasher.hash(normalizeDocument(q));
      const person = await tx.participant.findFirst({ where: { documentHash: hash }, select: { id: true } });
      return {
        ...where,
        holders: {
          some: { participantId: person?.id ?? '00000000-0000-7000-8000-000000000000', removedAt: null },
        },
      };
    }
    return {
      ...where,
      OR: [
        { teamName: { contains: q, mode: 'insensitive' } },
        {
          holders: {
            some: { removedAt: null, participant: { fullName: { contains: q, mode: 'insensitive' } } },
          },
        },
      ],
    };
  }

  private async decrypter(tx: Tx, organizationId: string) {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { dataKeyCiphertext: true },
    });
    const key = await this.keys.key(organizationId, org.dataKeyCiphertext);
    return (value: Uint8Array) => this.keys.decrypt(key, organizationId, PARTICIPANT_DOCUMENT_COLUMN, value);
  }

  private document(
    p: { documentType: string; documentEnc: Uint8Array | null },
    full: boolean,
    decrypt: (v: Uint8Array) => string,
  ): string | null {
    if (!p.documentEnc) return null;
    const value = decrypt(p.documentEnc);
    if (!full) return maskDocument(p.documentType, value);
    if (p.documentType === 'CPF' && value.length === 11) {
      return `${value.slice(0, 3)}.${value.slice(3, 6)}.${value.slice(6, 9)}-${value.slice(9)}`;
    }
    return value;
  }

  private toItem(
    r: Row,
    projections: Projections,
    decrypt: (v: Uint8Array) => string,
    today: string,
  ): RegistrationListItem {
    const lead = r.holders.find((h) => h.role !== 'STAFF');
    return {
      id: r.id,
      code: r.code,
      status: r.status,
      origin: r.origin,
      division: r.division,
      categories: r.categories.map((c) => c.categoryVersion.category.name),
      teamName: r.teamName,
      flags: r.flags,
      createdAt: r.createdAt.toISOString(),
      confirmedAt: r.confirmedAt?.toISOString() ?? null,
      holders: r.holders.map((h) => {
        const p = h.participant;
        const birthDate = civil(p.birthDate)!;
        return {
          participantId: p.id,
          role: h.role,
          staffRole: h.staffRole,
          name: p.socialName ?? p.fullName,
          age: ageOn(birthDate, today),
          ...(projections.personal && { birthDate, sportSex: p.sportSex }),
          ...(projections.contact && { email: p.email, phone: p.phone }),
          document: this.document(p, projections.document, decrypt),
        };
      }),
      ...(projections.personal &&
        r.division &&
        lead && {
          answers: Object.fromEntries(
            r.answers
              .filter((a) => a.participantId === lead.participantId && a.formField.dataClass === 'COMMON')
              .map((a) => [a.formField.key, a.value as never]),
          ),
        }),
      ...(projections.financial && {
        order: r.orderItem
          ? { total: fromDbCents(r.orderItem.totalCents), status: r.orderItem.order.status }
          : null,
      }),
    };
  }
}

const encodeCursor = (id: string) => Buffer.from(id, 'utf8').toString('base64url');
function decodeCursor(cursor: string): string {
  const id = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new ApiError('VALIDATION_FAILED', 'Cursor inválido.');
  return id;
}
