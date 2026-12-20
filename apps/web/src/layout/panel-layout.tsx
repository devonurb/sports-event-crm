import { useId, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate, useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { PermissionKey } from '@crm/shared-types';
import { ACCOUNT_QUERY_KEY, useAccount } from '../auth/use-account.js';
import { useApi } from '../lib/api-context.js';
import { ApiProblem, call, problemMessage } from '../lib/problem.js';
import { OrgProvider, useCan, useOrg, useOrgMe } from '../org/org-context.js';

interface NavItem {
  to: string;
  label: string;
  /** Item aparece só para quem tem a permissão (a API recusa de qualquer jeito). */
  permission?: PermissionKey;
}

const NAV: NavItem[] = [
  { to: '', label: 'Início' },
  { to: 'eventos', label: 'Eventos', permission: 'events.read' },
  { to: 'equipe', label: 'Equipe', permission: 'members.read' },
  { to: 'papeis', label: 'Papéis e permissões', permission: 'members.read' },
];

function NavEntry({ item, slug }: { item: NavItem; slug: string }) {
  const allowed = useCan(item.permission ?? 'organization.read');
  if (item.permission && !allowed) return null;
  return (
    <li>
      <NavLink to={`/o/${slug}${item.to ? `/${item.to}` : ''}`} end>
        {item.label}
      </NavLink>
    </li>
  );
}

export function AppSidebar() {
  const me = useOrg();
  return (
    <nav aria-label="Menu da organização" className="sidebar">
      <ul>
        {NAV.map((item) => (
          <NavEntry key={item.label} item={item} slug={me.organization.slug} />
        ))}
      </ul>
    </nav>
  );
}

/** Troca de organização: as que a pessoa participa vêm de `GET /account`. */
export function OrganizationSwitcher() {
  const me = useOrg();
  const account = useAccount();
  const navigate = useNavigate();
  const id = useId();
  const orgs = account.data?.organizations ?? [];
  return (
    <div className="switcher">
      <label htmlFor={id} className="visually-hidden">
        Organização
      </label>
      <select
        id={id}
        value={me.organization.slug}
        onChange={(e) => {
          const value = e.target.value;
          void navigate(value === '__new' ? '/organizacoes/nova' : `/o/${value}`);
        }}
      >
        {orgs.map((org) => (
          <option key={org.slug} value={org.slug}>
            {org.name}
          </option>
        ))}
        <option value="__new">+ Nova organização</option>
      </select>
    </div>
  );
}

export function AppHeader() {
  const me = useOrg();
  const client = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [failure, setFailure] = useState<string | null>(null);
  const logout = async () => {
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
    <header className="app-header">
      <Link to={`/o/${me.organization.slug}`} className="brand">
        {me.organization.tradeName}
      </Link>
      <OrganizationSwitcher />
      <span className="hint">{me.role.name}</span>
      <span className="spacer" />
      <Link to="/conta">Minha conta</Link>
      <button type="button" className="secondary" onClick={() => void logout()}>
        Sair
      </button>
      {failure && <p role="alert">{failure}</p>}
    </header>
  );
}

/** Painel da organização (`/o/:orgSlug/*`). Não membro recebe 404 da API: a página diz só "não encontrada". */
export function PanelLayout() {
  const { orgSlug = '' } = useParams();
  const me = useOrgMe(orgSlug);

  if (me.isPending) return <p role="status">Carregando…</p>;
  if (me.isError) {
    const notFound = me.error instanceof ApiProblem && me.error.status === 404;
    return (
      <main className="page">
        <h1>{notFound ? 'Organização não encontrada' : 'Não foi possível abrir a organização'}</h1>
        {!notFound && <p role="alert">{problemMessage(me.error)}</p>}
        <Link to="/">Voltar ao início</Link>
      </main>
    );
  }
  return (
    <OrgProvider me={me.data}>
      <div className="panel">
        <AppHeader />
        <AppSidebar />
        <main className="panel-main">
          {me.data.organization.status === 'SUSPENDED' && (
            <p role="status" className="banner warn">
              Organização suspensa: só leitura e exportações estão disponíveis.
            </p>
          )}
          {me.data.permissionsNeedingMfa.length > 0 && (
            <p role="status" className="banner">
              Algumas permissões do seu papel ficam inativas até você ativar a verificação em duas etapas.{' '}
              <Link to="/conta">Ativar agora</Link>
            </p>
          )}
          <Outlet />
        </main>
      </div>
    </OrgProvider>
  );
}

export function OrgHomePage() {
  const me = useOrg();
  return (
    <>
      <h1>{me.organization.tradeName}</h1>
      <p>
        Você está como <strong>{me.role.name}</strong>
        {me.eventScope.all
          ? ', com acesso a todos os eventos.'
          : `, com acesso a ${me.eventScope.eventIds.length} evento(s).`}
      </p>
    </>
  );
}
