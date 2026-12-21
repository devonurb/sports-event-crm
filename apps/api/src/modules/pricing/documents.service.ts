import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { uuidv7 } from '@crm/shared-types';
import type {
  CreateDocumentRequest,
  CreateDocumentVersionRequest,
  DocumentResponse,
  DocumentVersionResponse,
} from '@crm/validation';
import type { DocumentVersion, EventDocument, Prisma } from '@prisma/client';
import type { ActorContext } from '../../common/access/actor';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { TenantDb } from '../../database/tenant-db';
import { loadEvent, rule } from '../events/structure-store';
import type { RequestMeta } from '../identity/request-context';
import { PublicCache } from '../public/public-cache';

type Tx = Prisma.TransactionClient;
type DocumentRow = EventDocument & { versions: DocumentVersion[] };

/** SHA-256 do texto exatamente como é apresentado (PRD RF67; o aceite guarda esta versão). */
export const contentHash = (body: string) => createHash('sha256').update(body, 'utf8').digest('hex');

const summary = (v: DocumentVersion) => ({
  id: v.id,
  version: v.version,
  contentHash: v.contentHash,
  publishedAt: v.publishedAt.toISOString(),
});

function toDocumentResponse(d: DocumentRow): DocumentResponse {
  const current = d.versions.find((v) => v.id === d.currentVersionId) ?? d.versions.at(-1);
  if (!current) throw new ApiError('NOT_FOUND');
  return {
    id: d.id,
    kind: d.kind,
    title: d.title,
    currentVersion: summary(current),
    versions: d.versions.map(summary),
  };
}

export function toDocumentVersionResponse(
  d: Pick<EventDocument, 'id' | 'kind' | 'title'>,
  v: DocumentVersion,
): DocumentVersionResponse {
  return {
    ...summary(v),
    documentId: d.id,
    kind: d.kind,
    title: d.title,
    bodyMarkdown: v.bodyMarkdown ?? '',
  };
}

const versionsInclude = { versions: { orderBy: { version: 'asc' } } } satisfies Prisma.EventDocumentInclude;

/**
 * Documentos do evento com versões imutáveis (PRD RF67; ADR-0024). Uma versão nova não altera
 * a anterior: quem aceitou a versão 1 continua vinculado a ela.
 */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly cache: PublicCache,
  ) {}

  async list(eventId: string): Promise<DocumentResponse[]> {
    const tx = this.db.client();
    await loadEvent(tx, eventId);
    const rows = await tx.eventDocument.findMany({
      where: { eventId },
      include: versionsInclude,
      orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toDocumentResponse);
  }

  async create(
    actor: ActorContext,
    eventId: string,
    input: CreateDocumentRequest,
    meta: RequestMeta,
  ): Promise<DocumentResponse> {
    const tx = this.db.client();
    await this.cache.bustEvent((await loadEvent(tx, eventId, { forEdit: true })).slug);
    if (input.kind !== 'OTHER') {
      const taken = await tx.eventDocument.findFirst({
        where: { eventId, kind: input.kind },
        select: { id: true },
      });
      if (taken) {
        throw rule(
          'DOCUMENT_EXISTS',
          'kind',
          'Este evento já tem um documento deste tipo: publique uma nova versão.',
        );
      }
    }
    const documentId = uuidv7();
    const versionId = uuidv7();
    await tx.eventDocument.create({
      data: {
        id: documentId,
        organizationId: actor.organizationId,
        eventId,
        kind: input.kind,
        title: input.title,
      },
    });
    await tx.documentVersion.create({
      data: {
        id: versionId,
        organizationId: actor.organizationId,
        documentId,
        version: 1,
        contentHash: contentHash(input.bodyMarkdown),
        bodyMarkdown: input.bodyMarkdown,
      },
    });
    await tx.eventDocument.update({ where: { id: documentId }, data: { currentVersionId: versionId } });
    await this.record(
      tx,
      actor,
      'documents.create',
      documentId,
      { eventId, kind: input.kind, version: 1 },
      meta,
    );
    return this.load(tx, eventId, documentId);
  }

  async addVersion(
    actor: ActorContext,
    eventId: string,
    documentId: string,
    input: CreateDocumentVersionRequest,
    meta: RequestMeta,
  ): Promise<DocumentResponse> {
    const tx = this.db.client();
    await this.cache.bustEvent((await loadEvent(tx, eventId, { forEdit: true })).slug);
    const doc = await this.load(tx, eventId, documentId);
    const hash = contentHash(input.bodyMarkdown);
    if (doc.currentVersion.contentHash === hash) {
      throw rule('DOCUMENT_UNCHANGED', 'bodyMarkdown', 'O texto é igual ao da versão atual.');
    }
    const version = Math.max(...doc.versions.map((v) => v.version)) + 1;
    const versionId = uuidv7();
    await tx.documentVersion.create({
      data: {
        id: versionId,
        organizationId: actor.organizationId,
        documentId,
        version,
        contentHash: hash,
        bodyMarkdown: input.bodyMarkdown,
      },
    });
    await tx.eventDocument.update({ where: { id: documentId }, data: { currentVersionId: versionId } });
    await this.record(tx, actor, 'documents.version', documentId, { eventId, kind: doc.kind, version }, meta);
    return this.load(tx, eventId, documentId);
  }

  private async load(tx: Tx, eventId: string, documentId: string): Promise<DocumentResponse> {
    const row = await tx.eventDocument.findFirst({
      where: { id: documentId, eventId },
      include: versionsInclude,
    });
    if (!row) throw new ApiError('NOT_FOUND');
    return toDocumentResponse(row);
  }

  private record(
    tx: Tx,
    actor: ActorContext,
    action: string,
    documentId: string,
    metadata: Record<string, unknown>,
    meta: RequestMeta,
  ): Promise<void> {
    return this.audit.record(tx, {
      organizationId: actor.organizationId,
      action,
      actorType: 'USER',
      actorId: actor.userId,
      entityType: 'document',
      entityId: documentId,
      metadata,
      ip: meta.ip,
      requestId: meta.requestId,
    });
  }
}
