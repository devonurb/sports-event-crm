import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { formatMoney } from '@crm/shared-types';
import type { ParticipantExportRequest, RegistrationListItem } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { FormAlert } from '../lib/fields.js';
import { ApiProblem, problemMessage } from '../lib/problem.js';
import { useCan } from '../org/org-context.js';

const STATUS = {
  PENDING: 'Aguardando pagamento',
  CONFIRMED: 'Confirmada',
  EXPIRED: 'Expirada',
  WAITLISTED: 'Lista de espera',
  CANCELLED: 'Cancelada',
  REFUND_PENDING: 'Reembolso pendente',
  REFUNDED: 'Reembolsada',
  TRANSFERRED: 'Transferida',
} as const;
type Status = keyof typeof STATUS;

type Column = ParticipantExportRequest['columns'][number];

/** Colunas da exportação e a permissão que cada uma exige além de exportar (RBAC §5). */
const COLUMNS: { key: Column; label: string; needs: 'participants.read_contact' | null }[] = [
  { key: 'code', label: 'Inscrição', needs: null },
  { key: 'status', label: 'Situação', needs: null },
  { key: 'division', label: 'Divisão', needs: null },
  { key: 'category', label: 'Categoria', needs: null },
  { key: 'teamName', label: 'Equipe', needs: null },
  { key: 'role', label: 'Papel', needs: null },
  { key: 'fullName', label: 'Nome', needs: null },
  { key: 'document', label: 'Documento', needs: null },
  { key: 'birthDate', label: 'Nascimento', needs: 'participants.read_contact' },
  { key: 'sportSex', label: 'Sexo esportivo', needs: 'participants.read_contact' },
  { key: 'email', label: 'E-mail', needs: 'participants.read_contact' },
  { key: 'phone', label: 'Telefone', needs: 'participants.read_contact' },
  { key: 'answers', label: 'Respostas', needs: 'participants.read_contact' },
];

interface Filters {
  q: string;
  status: Status | '';
}

function ExportPanel({ orgSlug, eventId }: { orgSlug: string; eventId: string }) {
  const client = useApi();
  const contact = useCan('participants.read_contact');
  const allowed = COLUMNS.filter((c) => c.needs === null || contact);
  const [columns, setColumns] = useState<Set<Column>>(
    new Set(['code', 'status', 'division', 'category', 'fullName']),
  );
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const run = async () => {
    setFailure(null);
    setDone(null);
    const chosen = allowed.map((c) => c.key).filter((k) => columns.has(k));
    try {
      const result = await client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/registrations/export', {
        params: { path: { orgSlug, eventId } },
        body: { columns: chosen, status: ['CONFIRMED'] },
        parseAs: 'blob',
      } as never);
      const response = (result as { response: Response }).response;
      if (!response.ok) {
        const body = ((result as { error?: { code?: string } }).error ?? {}) as { code?: ApiProblem['code'] };
        throw new ApiProblem(response.status, body.code ?? 'INTERNAL_ERROR');
      }
      const blob = (result as { data: Blob }).data;
      const name =
        /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'inscritos.csv';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      setDone(
        `Arquivo gerado com ${response.headers.get('x-row-count') ?? '?'} linhas. A exportação foi registrada na auditoria.`,
      );
    } catch (error) {
      setFailure(problemMessage(error));
    }
  };
  return (
    <section className="card" aria-labelledby="export-title">
      <h2 id="export-title">Exportar inscritos confirmados</h2>
      <p className="hint">
        Pede o código do autenticador. Dados de saúde nunca são exportados. Trate o arquivo como confidencial
        e apague quando não precisar mais.
      </p>
      <fieldset className="permissions">
        <legend>Colunas</legend>
        {allowed.map((c) => (
          <div className="checkbox" key={c.key}>
            <input
              id={`ex-${c.key}`}
              type="checkbox"
              checked={columns.has(c.key)}
              onChange={(e) => {
                const next = new Set(columns);
                if (e.target.checked) next.add(c.key);
                else next.delete(c.key);
                setColumns(next);
              }}
            />
            <label htmlFor={`ex-${c.key}`}>{c.label}</label>
          </div>
        ))}
      </fieldset>
      <button type="button" disabled={columns.size === 0} onClick={() => void run()}>
        Baixar CSV
      </button>
      <FormAlert message={failure} />
      {done && <p role="status">{done}</p>}
    </section>
  );
}

/** Inscrições do evento no painel (S5-08). O que aparece de cada pessoa depende das permissões (RBAC §5). */
export function RegistrationsPage() {
  const { orgSlug = '', eventId = '' } = useParams();
  const client = useApi();
  const canExport = useCan('participants.export');
  const [draft, setDraft] = useState<Filters>({ q: '', status: '' });
  const [filters, setFilters] = useState<Filters>(draft);
  const list = useInfiniteQuery({
    queryKey: ['orgs', orgSlug, 'events', eventId, 'registrations', filters],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const result = await client.GET('/api/v1/orgs/{orgSlug}/events/{eventId}/registrations', {
        params: {
          path: { orgSlug, eventId },
          query: {
            ...(filters.q.trim() && { q: filters.q.trim() }),
            ...(filters.status && { status: filters.status }),
            ...(pageParam && { cursor: pageParam }),
          },
        },
      } as never);
      const r = result as {
        data?: { data: RegistrationListItem[]; meta: { nextCursor?: string | null } };
        response: Response;
        error?: { code?: ApiProblem['code'] };
      };
      if (!r.response.ok || !r.data)
        throw new ApiProblem(r.response.status, r.error?.code ?? 'INTERNAL_ERROR');
      return { items: r.data.data, next: r.data.meta.nextCursor ?? null };
    },
    getNextPageParam: (last) => last.next,
  });
  const search = (e: FormEvent) => {
    e.preventDefault();
    setFilters(draft);
  };
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div>
      <p>
        <Link to={`/o/${orgSlug}/eventos/${eventId}`}>← Evento</Link>
      </p>
      <h1>Inscrições</h1>
      <form className="inline-fields" role="search" onSubmit={search}>
        <div className="field">
          <label htmlFor="rl-q">Buscar</label>
          <input
            id="rl-q"
            value={draft.q}
            onChange={(e) => setDraft({ ...draft, q: e.target.value })}
            aria-describedby="rl-q-hint"
          />
          <p id="rl-q-hint" className="hint">
            Nome, equipe, código da inscrição ou CPF completo.
          </p>
        </div>
        <div className="field">
          <label htmlFor="rl-status">Situação</label>
          <select
            id="rl-status"
            value={draft.status}
            onChange={(e) => setDraft({ ...draft, status: e.target.value as Status | '' })}
          >
            <option value="">Todas</option>
            {Object.entries(STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <button type="submit">Filtrar</button>
      </form>
      {list.isPending && <p role="status">Carregando…</p>}
      {list.isError && <FormAlert message={problemMessage(list.error)} />}
      {list.isSuccess && rows.length === 0 && <p className="hint">Nenhuma inscrição encontrada.</p>}
      {rows.length > 0 && (
        <table className="table" aria-label="Inscrições">
          <thead>
            <tr>
              <th>Inscrição</th>
              <th>Pessoas</th>
              <th>Divisão</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.code}</strong>
                  {r.order && <span className="hint"> · {formatMoney(r.order.total)}</span>}
                </td>
                <td>
                  {r.teamName && <div>Equipe {r.teamName}</div>}
                  <ul className="plain">
                    {r.holders.map((h) => (
                      <li key={h.participantId}>
                        {h.name}{' '}
                        <span className="hint">
                          ({h.age} anos{h.document ? ` · ${h.document}` : ''}
                          {h.email ? ` · ${h.email}` : ''})
                        </span>
                      </li>
                    ))}
                  </ul>
                </td>
                <td>
                  {r.division.name}
                  {r.categories.length > 0 && <div className="hint">{r.categories.join(', ')}</div>}
                </td>
                <td>
                  <span
                    className={`badge ${r.status === 'CONFIRMED' ? 'ok' : r.status === 'PENDING' ? 'warn' : ''}`}
                  >
                    {STATUS[r.status as Status] ?? r.status}
                  </span>
                  {r.flags.length > 0 && <div className="hint">{r.flags.join(', ')}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.hasNextPage && (
        <button
          type="button"
          className="secondary"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          Carregar mais
        </button>
      )}
      {canExport && <ExportPanel orgSlug={orgSlug} eventId={eventId} />}
    </div>
  );
}
