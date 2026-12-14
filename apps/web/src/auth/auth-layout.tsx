import type { ReactNode } from 'react';
import { Link } from 'react-router';

export function AuthLayout({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="auth">
      <p className="brand">
        <Link to="/">Sports Event CRM</Link>
      </p>
      <section className="card" aria-labelledby="page-title">
        <h1 id="page-title">{title}</h1>
        {children}
      </section>
      {footer && <nav className="auth-footer">{footer}</nav>}
    </main>
  );
}
