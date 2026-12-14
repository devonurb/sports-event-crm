import { Navigate, Outlet, useLocation } from 'react-router';
import { problemMessage } from '../lib/problem.js';
import { useAccount } from './use-account.js';

/** Rotas que exigem sessão completa. Sessão parcial (MFA pendente) vai para a verificação. */
export function RequireAuth() {
  const account = useAccount();
  const location = useLocation();
  const next = encodeURIComponent(location.pathname + location.search);

  if (account.isPending) return <p role="status">Carregando…</p>;
  if (account.isError) return <p role="alert">{problemMessage(account.error)}</p>;
  if (!account.data) return <Navigate to={`/entrar?next=${next}`} replace />;
  if (account.data.mfaPending) return <Navigate to={`/verificacao?next=${next}`} replace />;
  return <Outlet />;
}
