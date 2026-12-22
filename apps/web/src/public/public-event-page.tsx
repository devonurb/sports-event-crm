import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { formatMoney } from '@crm/shared-types';
import type {
  DocumentVersionResponse,
  PublicEligibilityResponse,
  PublicEventResponse,
  QuoteResponse,
} from '@crm/validation';
import { SITUATION_LABELS } from '../events/pricing-sections.js';
import { formatInZone } from '../events/zoned-time.js';
import { useApi } from '../lib/api-context.js';
import { FormAlert } from '../lib/fields.js';
import { call, problemMessage } from '../lib/problem.js';

const BAND_LABELS = {
  AVAILABLE: 'Vagas disponíveis',
  FEW_LEFT: 'Últimas vagas',
  SOLD_OUT: 'Esgotado',
  UNAVAILABLE: 'Sem lote no momento',
} as const;

const BAND_CLASS = { AVAILABLE: 'ok', FEW_LEFT: 'warn', SOLD_OUT: 'danger', UNAVAILABLE: '' } as const;

export const publicKeys = {
  event: (slug: string) => ['public', 'event', slug] as const,
  document: (id: string) => ['public', 'document', id] as const,
};

export function usePublicEvent(slug: string, enabled = true) {
  const client = useApi();
  return useQuery({
    queryKey: publicKeys.event(slug),
    enabled: enabled && slug !== '',
    queryFn: () =>
      call(
        client.GET('/api/v1/public/events/{slug}', { params: { path: { slug } } }),
      ) as Promise<PublicEventResponse>,
    staleTime: 30_000,
  });
}

/** Título e descrição para buscadores e compartilhamento. A pré-renderização no servidor fica para depois (ADR-0025). */
function useDocumentMeta(event: PublicEventResponse | undefined) {
  useEffect(() => {
    if (!event) return;
    const previous = document.title;
    document.title = `${event.name} · inscrições`;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    meta.content =
      event.description?.slice(0, 160) ??
      `${event.sport.name} em ${event.venue.city}/${event.venue.state}, ${formatInZone(event.startsAt, event.timezone)}.`;
    return () => {
      document.title = previous;
    };
  }, [event]);
}

function DocumentLink({ versionId, title }: { versionId: string; title: string }) {
  const client = useApi();
  const [open, setOpen] = useState(false);
  const doc = useQuery({
    queryKey: publicKeys.document(versionId),
    enabled: open,
    staleTime: Infinity,
    queryFn: () =>
      call(
        client.GET('/api/v1/public/documents/{versionId}', { params: { path: { versionId } } }),
      ) as Promise<DocumentVersionResponse>,
  });
  return (
    <li>
      <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
        {title}
      </button>
      {open && doc.isPending && <p role="status">Carregando…</p>}
      {open && doc.data && (
        <div className="document-body" aria-label={title}>
          <pre>{doc.data.bodyMarkdown}</pre>
          <p className="hint">
            Versão {doc.data.version} · código de integridade {doc.data.contentHash.slice(0, 12)}
          </p>
        </div>
      )}
    </li>
  );
}

function EligibilityPanel({ event }: { event: PublicEventResponse }) {
  const client = useApi();
  const [birthDate, setBirthDate] = useState('');
  const [sportSex, setSportSex] = useState(event.sportSexValues[0] ?? '');
  const [result, setResult] = useState<PublicEligibilityResponse | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async () => {
    setFailure(null);
    try {
      setResult(
        (await call(
          client.POST('/api/v1/public/events/{slug}/eligibility', {
            params: { path: { slug: event.slug } },
            body: { birthDate, sportSex },
          }),
        )) as PublicEligibilityResponse,
      );
    } catch (error) {
      setFailure(problemMessage(error));
    }
  };
  return (
    <section className="card" aria-labelledby="eligibility-title">
      <h2 id="eligibility-title">Em quais categorias eu caibo?</h2>
      <p className="hint">Nada do que você informar aqui é guardado.</p>
      <div className="inline-fields">
        <div className="field">
          <label htmlFor="pe-birth">Data de nascimento</label>
          <input id="pe-birth" type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="pe-sex">Sexo esportivo</label>
          <select id="pe-sex" value={sportSex} onChange={(e) => setSportSex(e.target.value)}>
            {event.sportSexValues.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>
      </div>
      <button type="button" disabled={!birthDate} onClick={() => void run()}>
        Ver categorias
      </button>
      <FormAlert message={failure} />
      {result && (
        <ul aria-label="Categorias possíveis">
          {result.map((d) => (
            <li key={d.id}>
              <strong>{d.name}</strong>:{' '}
              {d.eligible
                ? d.categories
                    .filter((c) => c.eligible)
                    .map((c) => c.name)
                    .join(', ') || 'pode se inscrever'
                : d.reasons.map((r) => r.message).join('; ')}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function QuotePanel({ event }: { event: PublicEventResponse }) {
  const client = useApi();
  const open = event.divisions.filter((d) => d.batch && d.availability !== 'SOLD_OUT');
  const [divisionId, setDivisionId] = useState(open[0]?.id ?? '');
  const [couponCode, setCouponCode] = useState('');
  const [result, setResult] = useState<QuoteResponse | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  if (event.situation !== 'OPEN' || open.length === 0) return null;
  const run = async () => {
    setFailure(null);
    setResult(null);
    try {
      setResult(
        (await call(
          client.POST('/api/v1/public/events/{slug}/quote', {
            params: { path: { slug: event.slug } },
            body: { items: [{ divisionId }], ...(couponCode.trim() && { couponCode: couponCode.trim() }) },
          }),
        )) as QuoteResponse,
      );
    } catch (error) {
      setFailure(problemMessage(error));
    }
  };
  return (
    <section className="card" aria-labelledby="quote-title">
      <h2 id="quote-title">Quanto fica</h2>
      <div className="inline-fields">
        <div className="field">
          <label htmlFor="pq-division">Divisão</label>
          <select id="pq-division" value={divisionId} onChange={(e) => setDivisionId(e.target.value)}>
            {open.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="pq-coupon">Cupom</label>
          <input
            id="pq-coupon"
            value={couponCode}
            onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
          />
        </div>
      </div>
      <button type="button" onClick={() => void run()}>
        Calcular
      </button>
      <FormAlert message={failure} />
      {result && (
        <dl className="quote" aria-label="Valores">
          <dt>Inscrição</dt>
          <dd>{formatMoney(result.subtotal)}</dd>
          {result.discount.amount > 0 && (
            <>
              <dt>Desconto</dt>
              <dd>− {formatMoney(result.discount)}</dd>
            </>
          )}
          {result.serviceFee.amount > 0 && (
            <>
              <dt>Taxa de serviço</dt>
              <dd>{formatMoney(result.serviceFee)}</dd>
            </>
          )}
          <dt>Total</dt>
          <dd>
            <strong>{formatMoney(result.total)}</strong>
          </dd>
        </dl>
      )}
    </section>
  );
}

/**
 * Página pública do evento (PRD RF13; S4-07): sem login, vagas em faixas e preço do lote vigente já com a taxa
 * repassada. A inscrição fica em `/e/:slug/inscricao` (S5-09).
 */
export function PublicEventPage() {
  const { slug = '' } = useParams();
  const event = usePublicEvent(slug);
  useDocumentMeta(event.data);

  if (event.isPending)
    return (
      <main className="page">
        <p role="status">Carregando…</p>
      </main>
    );
  if (event.isError) {
    return (
      <main className="page">
        <h1>Evento não encontrado</h1>
        <p>{problemMessage(event.error)}</p>
        <Link to="/">Voltar ao início</Link>
      </main>
    );
  }
  const e = event.data;
  return (
    <main className="page public-event">
      <header className="page-header">
        <h1>{e.name}</h1>
        <span className={`badge ${e.situation === 'OPEN' ? 'ok' : ''}`}>{SITUATION_LABELS[e.situation]}</span>
      </header>
      <p>
        {e.sport.name} · {formatInZone(e.startsAt, e.timezone)} · {e.venue.name}, {e.venue.city}/
        {e.venue.state}
      </p>
      <p className="hint">
        Organização: {e.organization.name}. Inscrições de {formatInZone(e.registrationOpensAt, e.timezone)} a{' '}
        {formatInZone(e.registrationClosesAt, e.timezone)}.
      </p>
      {e.description && <p>{e.description}</p>}

      <section className="card" aria-labelledby="divisions-title">
        <h2 id="divisions-title">Divisões</h2>
        <table className="table" aria-label="Divisões">
          <thead>
            <tr>
              <th>Divisão</th>
              <th>Vagas</th>
              <th>Preço</th>
            </tr>
          </thead>
          <tbody>
            {e.divisions.map((d) => (
              <tr key={d.id}>
                <td>
                  {d.name}
                  {d.entryType === 'TEAM' && <span className="hint"> (equipe)</span>}
                </td>
                <td>
                  <span className={`badge ${BAND_CLASS[d.availability]}`}>{BAND_LABELS[d.availability]}</span>
                </td>
                <td>
                  {d.batch ? (
                    <>
                      {d.batch.price.amount === 0 ? 'Gratuito' : formatMoney(d.batch.price)}
                      {d.batch.serviceFee.amount > 0 && (
                        <span className="hint"> + {formatMoney(d.batch.serviceFee)} de taxa</span>
                      )}
                      <span className="hint">
                        {' '}
                        · {d.batch.name}
                        {d.batch.endsAt && ` até ${formatInZone(d.batch.endsAt, e.timezone)}`}
                      </span>
                    </>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {e.documents.length > 0 && (
        <section className="card" id="documentos" aria-labelledby="docs-title">
          <h2 id="docs-title">Documentos</h2>
          <ul>
            {e.documents.map((d) => (
              <DocumentLink key={d.versionId} versionId={d.versionId} title={d.title} />
            ))}
          </ul>
        </section>
      )}

      {e.situation === 'OPEN' && e.divisions.some((d) => d.batch && d.availability !== 'SOLD_OUT') && (
        <p>
          <Link className="button" to={`/e/${e.slug}/inscricao`}>
            Inscrever-se
          </Link>
        </p>
      )}

      <EligibilityPanel event={e} />
      <QuotePanel event={e} />
    </main>
  );
}
