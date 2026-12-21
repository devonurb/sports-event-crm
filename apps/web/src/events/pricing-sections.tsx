import { useState } from 'react';
import { formatMoney } from '@crm/shared-types';
import type {
  BatchResponse,
  CouponResponse,
  DocumentResponse,
  EventResponse,
  RegistrationSituation,
} from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { FormAlert } from '../lib/fields.js';
import { call, callEmpty, problemMessage } from '../lib/problem.js';
import { useCan, useOrg } from '../org/org-context.js';
import { ifMatch, useInvalidateStructure } from './use-events.js';
import { parseReais, useBatches, useCoupons, useDocuments, usePublicationCheck } from './use-pricing.js';
import { formatInZone, zonedToIso } from './zoned-time.js';

const brl = (amount: number) => ({ amount, currency: 'BRL' as const });

export const SITUATION_LABELS: Record<RegistrationSituation, string> = {
  NOT_OPEN: 'Inscrições ainda não abriram',
  OPEN: 'Inscrições abertas',
  SOLD_OUT: 'Esgotado',
  PAUSED: 'Inscrições pausadas',
  CLOSED: 'Inscrições encerradas',
};

/** Ação com mensagem de erro e invalidação do evento no fim, certo ou errado. */
function useAction(eventId: string) {
  const me = useOrg();
  const invalidate = useInvalidateStructure(me.organization.slug, eventId);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setFailure(null);
    setBusy(true);
    try {
      await fn();
      return true;
    } catch (error) {
      setFailure(problemMessage(error));
      return false;
    } finally {
      setBusy(false);
      await invalidate();
    }
  };
  return { failure, busy, run };
}

// Lotes (aba "Vagas e preço" do editor de divisão).

export function BatchesPanel({
  eventId,
  divisionId,
  timezone,
}: {
  eventId: string;
  divisionId: string;
  timezone: string;
}) {
  const me = useOrg();
  const client = useApi();
  const slug = me.organization.slug;
  const canEdit = useCan('pricing.manage');
  const batches = useBatches(slug, eventId, divisionId);
  const action = useAction(eventId);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const path = { orgSlug: slug, eventId, divisionId };
  const cents = parseReais(price);

  const add = async () => {
    if (cents === null) return;
    const done = await action.run(() =>
      call(
        client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/divisions/{divisionId}/batches', {
          params: { path },
          body: {
            name,
            price: brl(cents),
            ...(quantity && { quantity: Number(quantity) }),
            ...(endsAt && { endsAt: zonedToIso(endsAt, timezone) }),
            sortOrder: batches.data?.length ?? 0,
          },
        }),
      ),
    );
    if (done) {
      setName('');
      setPrice('');
      setQuantity('');
      setEndsAt('');
    }
  };
  const toggle = (b: BatchResponse) =>
    action.run(() =>
      call(
        client.PATCH('/api/v1/orgs/{orgSlug}/events/{eventId}/divisions/{divisionId}/batches/{batchId}', {
          params: { path: { ...path, batchId: b.id } },
          body: { active: !b.active },
          headers: ifMatch(b),
        }),
      ),
    );
  const remove = (b: BatchResponse) =>
    action.run(() =>
      callEmpty(
        client.DELETE('/api/v1/orgs/{orgSlug}/events/{eventId}/divisions/{divisionId}/batches/{batchId}', {
          params: { path: { ...path, batchId: b.id } },
          headers: ifMatch(b),
        }),
      ),
    );

  return (
    <section aria-labelledby="batches-title">
      <h3 id="batches-title">Lotes</h3>
      <p className="hint">
        Vale o primeiro lote ativo, na ordem, dentro do período e com saldo. Quando ele acaba, o seguinte
        assume.
      </p>
      {batches.isError && <p role="alert">{problemMessage(batches.error)}</p>}
      {batches.data && batches.data.length === 0 && <p className="hint">Nenhum lote ainda.</p>}
      {batches.data && batches.data.length > 0 && (
        <table className="table" aria-label="Lotes">
          <thead>
            <tr>
              <th>Lote</th>
              <th>Preço</th>
              <th>Até</th>
              <th>Vendidos</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {batches.data.map((b) => (
              <tr key={b.id}>
                <td>
                  {b.name} {b.current && <span className="badge ok">vigente</span>}
                  {!b.active && <span className="badge">inativo</span>}
                </td>
                <td>{b.price.amount === 0 ? 'Gratuito' : formatMoney(b.price)}</td>
                <td>{b.endsAt ? formatInZone(b.endsAt, timezone) : '—'}</td>
                <td>
                  {b.sold}
                  {b.quantity ? ` de ${b.quantity}` : ''}
                </td>
                <td>
                  {canEdit && (
                    <>
                      <button type="button" className="secondary" onClick={() => void toggle(b)}>
                        {b.active ? 'Desativar' : 'Ativar'}
                      </button>{' '}
                      {b.sold + b.reserved === 0 && (
                        <button type="button" className="secondary" onClick={() => void remove(b)}>
                          Excluir
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {canEdit && (
        <fieldset>
          <legend>Novo lote</legend>
          <div className="inline-fields">
            <div className="field">
              <label htmlFor="batch-name">Nome do lote</label>
              <input id="batch-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="batch-price">Preço (R$)</label>
              <input
                id="batch-price"
                inputMode="decimal"
                placeholder="89,90"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="batch-quantity">Quantidade</label>
              <input
                id="batch-quantity"
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="batch-ends">Vale até</label>
              <input
                id="batch-ends"
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
              />
            </div>
          </div>
          <p className="hint">
            Preço 0 = inscrição gratuita. Sem quantidade, o lote vale até a data ou até acabar a vaga.
          </p>
          <button
            type="button"
            disabled={!name.trim() || cents === null || action.busy}
            onClick={() => void add()}
          >
            Adicionar lote
          </button>
        </fieldset>
      )}
      <FormAlert message={action.failure} />
    </section>
  );
}

// Cupons.

function couponValue(c: Pick<CouponResponse, 'type' | 'value'>): string {
  return c.type === 'PERCENT' ? `${(c.value / 100).toLocaleString('pt-BR')}%` : formatMoney(brl(c.value));
}

export function CouponsSection({ eventId }: { eventId: string }) {
  const me = useOrg();
  const client = useApi();
  const slug = me.organization.slug;
  const canEdit = useCan('coupons.manage');
  const coupons = useCoupons(slug, eventId);
  const action = useAction(eventId);
  const [code, setCode] = useState('');
  const [type, setType] = useState<'PERCENT' | 'FIXED'>('PERCENT');
  const [value, setValue] = useState('');
  const [maxUses, setMaxUses] = useState('');

  const parsed =
    type === 'PERCENT'
      ? (() => {
          const n = Number(value.replace(',', '.'));
          return Number.isFinite(n) && n > 0 && n <= 100 ? Math.round(n * 100) : null;
        })()
      : parseReais(value);

  const add = async () => {
    if (parsed === null) return;
    const done = await action.run(() =>
      call(
        client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/coupons', {
          params: { path: { orgSlug: slug, eventId } },
          body: { code, type, value: parsed, ...(maxUses && { maxUses: Number(maxUses) }) },
        }),
      ),
    );
    if (done) {
      setCode('');
      setValue('');
      setMaxUses('');
    }
  };
  const toggle = (c: CouponResponse) =>
    action.run(() =>
      call(
        client.PATCH('/api/v1/orgs/{orgSlug}/events/{eventId}/coupons/{couponId}', {
          params: { path: { orgSlug: slug, eventId, couponId: c.id } },
          body: { active: !c.active },
          headers: ifMatch(c),
        }),
      ),
    );

  return (
    <section className="card" aria-labelledby="coupons-title">
      <h2 id="coupons-title">Cupons</h2>
      {coupons.isError && <p role="alert">{problemMessage(coupons.error)}</p>}
      {coupons.data && coupons.data.length === 0 && <p className="hint">Nenhum cupom ainda.</p>}
      {coupons.data && coupons.data.length > 0 && (
        <ul aria-label="Cupons">
          {coupons.data.map((c) => (
            <li key={c.id}>
              <code>{c.code}</code> {couponValue(c)} de desconto{' '}
              <span className="hint">
                · usado {c.usedCount}
                {c.maxUses ? ` de ${c.maxUses}` : ''} vez(es)
              </span>{' '}
              {!c.active && <span className="badge">inativo</span>}
              {canEdit && (
                <button type="button" className="secondary" onClick={() => void toggle(c)}>
                  {c.active ? 'Desativar' : 'Ativar'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <fieldset>
          <legend>Novo cupom</legend>
          <div className="inline-fields">
            <div className="field">
              <label htmlFor="coupon-code">Código</label>
              <input id="coupon-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
            </div>
            <div className="field">
              <label htmlFor="coupon-type">Tipo</label>
              <select
                id="coupon-type"
                value={type}
                onChange={(e) => setType(e.target.value as 'PERCENT' | 'FIXED')}
              >
                <option value="PERCENT">Percentual</option>
                <option value="FIXED">Valor fixo por inscrição</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="coupon-value">{type === 'PERCENT' ? 'Desconto (%)' : 'Desconto (R$)'}</label>
              <input
                id="coupon-value"
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="coupon-max">Usos no total</label>
              <input
                id="coupon-max"
                type="number"
                min={1}
                value={maxUses}
                onChange={(e) => setMaxUses(e.target.value)}
              />
            </div>
          </div>
          <button
            type="button"
            disabled={code.length < 3 || parsed === null || action.busy}
            onClick={() => void add()}
          >
            Criar cupom
          </button>
        </fieldset>
      )}
      <FormAlert message={action.failure} />
    </section>
  );
}

// Documentos.

const DOCUMENT_KINDS = [
  ['REGULATION', 'Regulamento'],
  ['LIABILITY_WAIVER', 'Termo de responsabilidade'],
  ['PRIVACY_POLICY', 'Aviso de privacidade'],
  ['MINOR_AUTHORIZATION', 'Autorização para menores'],
  ['OTHER', 'Outro'],
] as const;

function DocumentRow({ eventId, doc }: { eventId: string; doc: DocumentResponse }) {
  const me = useOrg();
  const client = useApi();
  const canEdit = useCan('events.update');
  const action = useAction(eventId);
  const [body, setBody] = useState<string | null>(null);
  const publish = async () => {
    if (body === null) return;
    const done = await action.run(() =>
      call(
        client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/documents/{documentId}/versions', {
          params: { path: { orgSlug: me.organization.slug, eventId, documentId: doc.id } },
          body: { bodyMarkdown: body },
        }),
      ),
    );
    if (done) setBody(null);
  };
  return (
    <li>
      <strong>{doc.title}</strong>{' '}
      <span className="hint">
        versão {doc.currentVersion.version} ·{' '}
        {new Date(doc.currentVersion.publishedAt).toLocaleDateString('pt-BR')}
      </span>{' '}
      {canEdit && body === null && (
        <button type="button" className="secondary" onClick={() => setBody('')}>
          Nova versão
        </button>
      )}
      {body !== null && (
        <div className="field">
          <label htmlFor={`doc-${doc.id}`}>Texto da versão {doc.currentVersion.version + 1}</label>
          <textarea id={`doc-${doc.id}`} rows={8} value={body} onChange={(e) => setBody(e.target.value)} />
          <p className="hint">Quem já aceitou a versão anterior continua vinculado a ela.</p>
          <button
            type="button"
            disabled={body.trim().length < 20 || action.busy}
            onClick={() => void publish()}
          >
            Publicar versão
          </button>{' '}
          <button type="button" className="secondary" onClick={() => setBody(null)}>
            Cancelar
          </button>
        </div>
      )}
      <FormAlert message={action.failure} />
    </li>
  );
}

export function DocumentsSection({ eventId }: { eventId: string }) {
  const me = useOrg();
  const client = useApi();
  const canEdit = useCan('events.update');
  const documents = useDocuments(me.organization.slug, eventId);
  const action = useAction(eventId);
  const [kind, setKind] = useState<(typeof DOCUMENT_KINDS)[number][0]>('REGULATION');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const taken = new Set(documents.data?.filter((d) => d.kind !== 'OTHER').map((d) => d.kind));
  const add = async () => {
    const done = await action.run(() =>
      call(
        client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/documents', {
          params: { path: { orgSlug: me.organization.slug, eventId } },
          body: { kind, title: title || DOCUMENT_KINDS.find(([k]) => k === kind)![1], bodyMarkdown: body },
        }),
      ),
    );
    if (done) {
      setTitle('');
      setBody('');
    }
  };
  return (
    <section className="card" aria-labelledby="documents-title">
      <h2 id="documents-title">Documentos</h2>
      <p className="hint">
        Regulamento, termo de responsabilidade e aviso de privacidade são obrigatórios para publicar.
      </p>
      {documents.isError && <p role="alert">{problemMessage(documents.error)}</p>}
      {documents.data && (
        <ul aria-label="Documentos">
          {documents.data.map((d) => (
            <DocumentRow key={d.id} eventId={eventId} doc={d} />
          ))}
        </ul>
      )}
      {canEdit && (
        <fieldset>
          <legend>Novo documento</legend>
          <div className="inline-fields">
            <div className="field">
              <label htmlFor="doc-kind">Tipo</label>
              <select
                id="doc-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as (typeof DOCUMENT_KINDS)[number][0])}
              >
                {DOCUMENT_KINDS.map(([k, label]) => (
                  <option key={k} value={k} disabled={taken.has(k)}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="doc-title">Título</label>
              <input id="doc-title" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="doc-body">Texto (Markdown)</label>
            <textarea id="doc-body" rows={8} value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          <button type="button" disabled={body.trim().length < 20 || action.busy} onClick={() => void add()}>
            Publicar documento
          </button>
        </fieldset>
      )}
      <FormAlert message={action.failure} />
    </section>
  );
}

// Publicação.

export function PublicationSection({ event }: { event: EventResponse }) {
  const me = useOrg();
  const client = useApi();
  const slug = me.organization.slug;
  const canPublish = useCan('events.publish');
  const isDraft = event.status === 'DRAFT';
  const check = usePublicationCheck(slug, event.id, isDraft);
  const action = useAction(event.id);
  const params = { params: { path: { orgSlug: slug, eventId: event.id } }, headers: ifMatch(event) };
  const publish = () =>
    action.run(() => call(client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/publish', params)));
  const pause = () =>
    action.run(() => call(client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/pause', params)));
  const resume = () =>
    action.run(() => call(client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/resume', params)));

  return (
    <section className="card" aria-labelledby="publication-title">
      <h2 id="publication-title">Publicação</h2>
      <p>
        <span className={`badge ${event.situation === 'OPEN' ? 'ok' : ''}`}>
          {SITUATION_LABELS[event.situation]}
        </span>
        {!isDraft && (
          <>
            {' '}
            · página pública: <a href={`/e/${event.slug}`}>/e/{event.slug}</a>
          </>
        )}
      </p>
      {isDraft && check.data && !check.data.ready && (
        <>
          <p>Antes de publicar:</p>
          <ul aria-label="Pendências para publicar">
            {check.data.missing.map((m) => (
              <li key={m.code}>{m.message}</li>
            ))}
          </ul>
        </>
      )}
      {canPublish && isDraft && (
        <button type="button" disabled={!check.data?.ready || action.busy} onClick={() => void publish()}>
          Publicar evento
        </button>
      )}
      {canPublish && event.status === 'PUBLISHED' && !event.registrationPaused && (
        <button type="button" className="secondary" disabled={action.busy} onClick={() => void pause()}>
          Pausar inscrições
        </button>
      )}
      {canPublish && event.status === 'PUBLISHED' && event.registrationPaused && (
        <button type="button" disabled={action.busy} onClick={() => void resume()}>
          Retomar inscrições
        </button>
      )}
      <FormAlert message={action.failure} />
    </section>
  );
}
