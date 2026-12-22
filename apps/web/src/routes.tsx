import { Link, type RouteObject } from 'react-router';
import { AccountPage } from './account/account-page.js';
import { LoginPage } from './auth/login-page.js';
import { MfaChallengePage } from './auth/mfa-challenge-page.js';
import { ForgotPasswordPage, ResetPasswordPage } from './auth/password-pages.js';
import { RequireAuth } from './auth/require-auth.js';
import { SignupPage } from './auth/signup-page.js';
import { useAccount } from './auth/use-account.js';
import { VerifyEmailPage } from './auth/verify-email-page.js';
import { HealthStatus } from './health-status.js';
import { OrgHomePage, PanelLayout } from './layout/panel-layout.js';
import { DivisionEditorPage } from './events/division-editor.js';
import { EventPage } from './events/event-page.js';
import { CreateEventPage, EventsPage } from './events/events-page.js';
import { AcceptInvitationPage } from './org/accept-invitation-page.js';
import { CreateOrganizationPage } from './org/create-organization-page.js';
import { RolesPage } from './org/roles-page.js';
import { OrderPage } from './public/order-page.js';
import { PublicEventPage } from './public/public-event-page.js';
import { RegistrationPage } from './public/registration-page.js';
import { RegistrationsPage } from './events/registrations-page.js';
import { TeamPage } from './org/team-page.js';

function HomePage() {
  const account = useAccount();
  return (
    <main className="page">
      <h1>Sports Event CRM</h1>
      <HealthStatus />
      {account.data && !account.data.mfaPending ? (
        <>
          <h2>Suas organizações</h2>
          {account.data.organizations.length > 0 ? (
            <ul>
              {account.data.organizations.map((org) => (
                <li key={org.slug}>
                  <Link to={`/o/${org.slug}`}>{org.name}</Link> <span className="hint">{org.roleName}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">Você ainda não participa de nenhuma organização.</p>
          )}
          <nav className="actions">
            <Link to="/organizacoes/nova">Criar organização</Link>
            <Link to="/conta">Minha conta</Link>
          </nav>
        </>
      ) : (
        <nav className="actions">
          <Link to="/entrar">Entrar</Link>
        </nav>
      )}
    </main>
  );
}

function NotFound() {
  return (
    <main className="page">
      <h1>Página não encontrada</h1>
      <Link to="/">Voltar ao início</Link>
    </main>
  );
}

/** Caminhos em português: os links dos e-mails (worker) apontam para `/verificar-email` e `/redefinir-senha`. */
export const routes: RouteObject[] = [
  { path: '/', element: <HomePage /> },
  { path: '/entrar', element: <LoginPage /> },
  { path: '/verificacao', element: <MfaChallengePage /> },
  { path: '/cadastro', element: <SignupPage /> },
  { path: '/verificar-email', element: <VerifyEmailPage /> },
  { path: '/esqueci-senha', element: <ForgotPasswordPage /> },
  { path: '/redefinir-senha', element: <ResetPasswordPage /> },
  { path: '/convite', element: <AcceptInvitationPage /> },
  // Página pública do evento: sem login (PRD RF13).
  { path: '/e/:slug', element: <PublicEventPage /> },
  { path: '/e/:slug/inscricao', element: <RegistrationPage /> },
  // Link do e-mail do pedido (worker): `/pedido#token=...`.
  { path: '/pedido', element: <OrderPage /> },
  {
    element: <RequireAuth />,
    children: [
      { path: '/conta', element: <AccountPage /> },
      { path: '/organizacoes/nova', element: <CreateOrganizationPage /> },
      {
        path: '/o/:orgSlug',
        element: <PanelLayout />,
        children: [
          { index: true, element: <OrgHomePage /> },
          { path: 'eventos', element: <EventsPage /> },
          { path: 'eventos/novo', element: <CreateEventPage /> },
          { path: 'eventos/:eventId', element: <EventPage /> },
          { path: 'eventos/:eventId/divisoes/:divisionId', element: <DivisionEditorPage /> },
          { path: 'eventos/:eventId/inscricoes', element: <RegistrationsPage /> },
          { path: 'equipe', element: <TeamPage /> },
          { path: 'papeis', element: <RolesPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <NotFound /> },
];
