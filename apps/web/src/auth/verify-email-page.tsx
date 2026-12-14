import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { emailRequestSchema } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { Field, FormAlert } from '../lib/fields.js';
import { useHashToken } from '../lib/hash-token.js';
import { call, problemMessage } from '../lib/problem.js';
import { AuthLayout } from './auth-layout.js';

type State = { kind: 'verifying' } | { kind: 'done' } | { kind: 'failed'; message: string };

export function VerifyEmailPage() {
  const client = useApi();
  const [state, setState] = useState<State>({ kind: 'verifying' });
  const token = useHashToken();
  const started = useRef(false);

  useEffect(() => {
    // StrictMode monta duas vezes; o token é de uso único.
    if (started.current) return;
    started.current = true;
    if (!token) {
      setState({ kind: 'failed', message: 'Link incompleto. Abra o link do e-mail novamente.' });
      return;
    }
    call(client.POST('/api/v1/auth/verify-email', { body: { token } }))
      .then(() => setState({ kind: 'done' }))
      .catch((error: unknown) => setState({ kind: 'failed', message: problemMessage(error) }));
  }, [client, token]);

  if (state.kind === 'verifying') {
    return (
      <AuthLayout title="Confirmando e-mail">
        <p role="status">Confirmando…</p>
      </AuthLayout>
    );
  }
  if (state.kind === 'done') {
    return (
      <AuthLayout title="E-mail confirmado" footer={<Link to="/entrar">Entrar</Link>}>
        <p role="status">Pronto! Sua conta está ativa.</p>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Não foi possível confirmar" footer={<Link to="/entrar">Voltar ao login</Link>}>
      <p role="alert">{state.message}</p>
      <ResendVerification />
    </AuthLayout>
  );
}

type EmailInput = z.input<typeof emailRequestSchema>;
type EmailOutput = z.output<typeof emailRequestSchema>;

function ResendVerification() {
  const client = useApi();
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<EmailInput, unknown, EmailOutput>({
    resolver: zodResolver(emailRequestSchema),
    defaultValues: { email: '' },
  });
  if (sent) return <p role="status">Se houver uma conta pendente com esse e-mail, enviamos um novo link.</p>;
  const submit = form.handleSubmit(async (body) => {
    setFailure(null);
    try {
      await call(client.POST('/api/v1/auth/verify-email/resend', { body }));
      setSent(true);
    } catch (error) {
      setFailure(problemMessage(error));
    }
  });
  return (
    <form onSubmit={submit} noValidate>
      <h2>Receber um novo link</h2>
      <FormAlert message={failure} />
      <Field
        id="email"
        label="E-mail"
        type="email"
        autoComplete="email"
        registration={form.register('email')}
        error={form.formState.errors.email}
      />
      <button type="submit" disabled={form.formState.isSubmitting}>
        Reenviar
      </button>
    </form>
  );
}
