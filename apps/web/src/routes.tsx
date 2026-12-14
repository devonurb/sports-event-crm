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

function HomePage() {
  const account = useAccount();
  return (
    <main className="page">
      <h1>Sports Event CRM</h1>
      <HealthStatus />
      <nav className="actions">
        {account.data ? <Link to="/conta">Minha conta</Link> : <Link to="/entrar">Entrar</Link>}
      </nav>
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
  { element: <RequireAuth />, children: [{ path: '/conta', element: <AccountPage /> }] },
  { path: '*', element: <NotFound /> },
];
