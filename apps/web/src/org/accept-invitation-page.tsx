import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { invitationTokenSchema } from '@crm/validation';
import { AuthLayout } from '../auth/auth-layout.js';
import { ACCOUNT_QUERY_KEY, useAccount } from '../auth/use-account.js';
import { useApi } from '../lib/api-context.js';
import { FormAlert } from '../lib/fields.js';
import { useHashToken } from '../lib/hash-token.js';
import { ApiProblem, call, problemMessage } from '../lib/problem.js';

const STORAGE_KEY = 'crm:invitation-token';

/**
 * Token do convite: do fragmento do link (`/convite#token=`) ou, depois de passar pelo login, da sessionStorage
 * desta aba. Nunca vai para a URL de redirecionamento, que pode parar em logs.
 */
function useInvitationToken(): string | null {
  const fromHash = useHashToken();
  const [token] = useState(() => {
    if (fromHash) {
      sessionStorage.setItem(STORAGE_KEY, fromHash);
      return fromHash;
    }
    return sessionStorage.getItem(STORAGE_KEY);
  });
  return token && invitationTokenSchema.safeParse(token).success ? token : null;
}

export function AcceptInvitationPage() {
  const token = useInvitationToken();
  const account = useAccount();
  const client = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!token) {
    return (
      <AuthLayout title="Convite" footer={<Link to="/">Ir para o início</Link>}>
        <p role="alert">
          Este link de convite é inválido. Peça um novo convite a quem administra a organização.
        </p>
      </AuthLayout>
    );
  }
  if (account.isPending) return <p role="status">Carregando…</p>;
  if (!account.data || account.data.mfaPending) {
    const next = encodeURIComponent('/convite');
    return (
      <AuthLayout title="Você foi convidado" footer={<Link to={`/cadastro`}>Ainda não tenho conta</Link>}>
        <p>Entre com o e-mail que recebeu o convite para entrar na equipe.</p>
        <p className="hint">
          Se ainda não tem conta, crie uma com esse e-mail, confirme-o e abra o link do convite de novo.
        </p>
        <Link to={`/entrar?next=${next}`} className="button">
          Entrar
        </Link>
      </AuthLayout>
    );
  }

  const accept = async () => {
    setFailure(null);
    setBusy(true);
    try {
      const result = await call(client.POST('/api/v1/account/invitations/accept', { body: { token } }));
      sessionStorage.removeItem(STORAGE_KEY);
      await queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY });
      await navigate(`/o/${result.organization.slug}`, { replace: true });
    } catch (error) {
      setFailure(
        error instanceof ApiProblem && error.code === 'TOKEN_INVALID'
          ? `Este convite expirou, já foi usado ou não é para ${account.data?.email}. Peça um novo convite.`
          : problemMessage(error),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="Você foi convidado" footer={<Link to="/">Agora não</Link>}>
      <FormAlert message={failure} />
      <p>
        Aceitar o convite com a conta <strong>{account.data.email}</strong>?
      </p>
      <button type="button" disabled={busy} onClick={() => void accept()}>
        Aceitar convite
      </button>
    </AuthLayout>
  );
}
