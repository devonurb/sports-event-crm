import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useApi } from '../lib/api-context.js';
import { FormAlert } from '../lib/fields.js';
import { call, problemMessage } from '../lib/problem.js';
import { ACCOUNT_QUERY_KEY, useAccount } from '../auth/use-account.js';
import { MfaSection } from './mfa-section.js';
import { SessionsSection } from './sessions-section.js';

export function AccountPage() {
  const account = useAccount();
  const client = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [failure, setFailure] = useState<string | null>(null);

  if (!account.data) return null; // RequireAuth garante a sessão.
  const me = account.data;

  const logout = async () => {
    setFailure(null);
    try {
      await call(client.POST('/api/v1/auth/logout'));
      queryClient.clear();
      queryClient.setQueryData(ACCOUNT_QUERY_KEY, null);
      await navigate('/entrar', { replace: true });
    } catch (error) {
      setFailure(problemMessage(error));
    }
  };

  return (
    <main className="page">
      <header className="page-header">
        <h1>Minha conta</h1>
        <button type="button" className="secondary" onClick={() => void logout()}>
          Sair
        </button>
      </header>
      <FormAlert message={failure} />
      <section aria-labelledby="profile-title" className="card">
        <h2 id="profile-title">Perfil</h2>
        <dl>
          <dt>Nome</dt>
          <dd>{me.fullName}</dd>
          <dt>E-mail</dt>
          <dd>{me.email}</dd>
        </dl>
        {me.organizations.length > 0 ? (
          <>
            <h3>Organizações</h3>
            <ul>
              {me.organizations.map((org) => (
                <li key={org.slug}>
                  <Link to={`/o/${org.slug}`}>{org.name}</Link> <span className="hint">{org.roleName}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="hint">Você ainda não participa de nenhuma organização.</p>
        )}
      </section>
      <MfaSection mfaEnabled={me.mfaEnabled} />
      <SessionsSection />
    </main>
  );
}
