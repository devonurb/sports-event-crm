import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '../lib/api-context.js';
import { FormAlert } from '../lib/fields.js';
import { call, problemMessage } from '../lib/problem.js';

const SESSIONS_KEY = ['account', 'sessions'] as const;
const when = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

/** Resumo legível do User-Agent, sem biblioteca: navegador e sistema mais comuns. */
export function describeUserAgent(ua: string | null): string {
  if (!ua) return 'Dispositivo desconhecido';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Navegador';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : null;
  return os ? `${browser} no ${os}` : browser;
}

export function SessionsSection() {
  const client = useApi();
  const queryClient = useQueryClient();
  const sessions = useQuery({
    queryKey: SESSIONS_KEY,
    queryFn: () => call(client.GET('/api/v1/account/sessions')),
  });
  const revoke = useMutation({
    mutationFn: (id: string) =>
      call(client.DELETE('/api/v1/account/sessions/{id}', { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SESSIONS_KEY }),
  });

  return (
    <section aria-labelledby="sessions-title" className="card">
      <h2 id="sessions-title">Sessões ativas</h2>
      {revoke.isError && <FormAlert message={problemMessage(revoke.error)} />}
      {sessions.isPending ? (
        <p role="status">Carregando…</p>
      ) : sessions.isError ? (
        <p role="alert">{problemMessage(sessions.error)}</p>
      ) : (
        <ul className="sessions">
          {sessions.data.map((s) => (
            <li key={s.id}>
              <div>
                <strong>{describeUserAgent(s.userAgent)}</strong>
                {s.current && <span className="badge ok">Esta sessão</span>}
                <p className="hint">
                  {s.ip ?? 'IP desconhecido'} · último acesso {when.format(new Date(s.lastSeenAt))}
                </p>
              </div>
              {!s.current && (
                <button
                  type="button"
                  className="secondary"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(s.id)}
                  aria-label={`Encerrar sessão: ${describeUserAgent(s.userAgent)}, ${s.ip ?? 'IP desconhecido'}`}
                >
                  Encerrar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
