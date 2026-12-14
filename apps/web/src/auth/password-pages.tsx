import { useState } from 'react';
import { Link } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { emailRequestSchema, newPasswordSchema, PASSWORD_MIN } from '@crm/validation';
import { useQueryClient } from '@tanstack/react-query';
import { useApi } from '../lib/api-context.js';
import { Field, FormAlert } from '../lib/fields.js';
import { useHashToken } from '../lib/hash-token.js';
import { applyFieldErrors, call, problemMessage } from '../lib/problem.js';
import { AuthLayout } from './auth-layout.js';
import { ACCOUNT_QUERY_KEY } from './use-account.js';

type EmailInput = z.input<typeof emailRequestSchema>;
type EmailOutput = z.output<typeof emailRequestSchema>;

export function ForgotPasswordPage() {
  const client = useApi();
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<EmailInput, unknown, EmailOutput>({
    resolver: zodResolver(emailRequestSchema),
    defaultValues: { email: '' },
  });

  const submit = form.handleSubmit(async (body) => {
    setFailure(null);
    try {
      await call(client.POST('/api/v1/auth/password/forgot', { body }));
      setSent(true);
    } catch (error) {
      setFailure(problemMessage(error));
    }
  });

  return (
    <AuthLayout title="Recuperar senha" footer={<Link to="/entrar">Voltar ao login</Link>}>
      {sent ? (
        // Resposta sempre igual, exista ou não a conta (SECURITY §7.1).
        <p role="status">
          Se houver uma conta com esse e-mail, enviamos um link para redefinir a senha. Ele vale por 1 hora.
        </p>
      ) : (
        <form onSubmit={submit} noValidate>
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
            Enviar link
          </button>
        </form>
      )}
    </AuthLayout>
  );
}

const resetFormSchema = z
  .object({ newPassword: newPasswordSchema, confirmation: z.string() })
  .refine((v) => v.newPassword === v.confirmation, {
    path: ['confirmation'],
    error: 'As senhas não coincidem',
  });
type ResetForm = z.infer<typeof resetFormSchema>;

export function ResetPasswordPage() {
  const client = useApi();
  const queryClient = useQueryClient();
  const token = useHashToken();
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<ResetForm>({
    resolver: zodResolver(resetFormSchema),
    defaultValues: { newPassword: '', confirmation: '' },
  });

  if (!token) {
    return (
      <AuthLayout title="Link incompleto" footer={<Link to="/esqueci-senha">Pedir um novo link</Link>}>
        <p role="alert">Abra o link do e-mail novamente ou peça um novo.</p>
      </AuthLayout>
    );
  }
  if (done) {
    return (
      <AuthLayout title="Senha redefinida" footer={<Link to="/entrar">Entrar</Link>}>
        <p role="status">Sua senha foi alterada e todas as sessões abertas foram encerradas.</p>
      </AuthLayout>
    );
  }

  const submit = form.handleSubmit(async ({ newPassword }) => {
    setFailure(null);
    try {
      await call(client.POST('/api/v1/auth/password/reset', { body: { token, newPassword } }));
      queryClient.setQueryData(ACCOUNT_QUERY_KEY, null);
      setDone(true);
    } catch (error) {
      if (!applyFieldErrors(error, form.setError, ['newPassword'])) setFailure(problemMessage(error));
    }
  });

  const { errors, isSubmitting } = form.formState;
  return (
    <AuthLayout title="Nova senha" footer={<Link to="/esqueci-senha">Pedir um novo link</Link>}>
      <form onSubmit={submit} noValidate>
        <FormAlert message={failure} />
        <Field
          id="newPassword"
          label="Nova senha"
          type="password"
          autoComplete="new-password"
          hint={`Pelo menos ${PASSWORD_MIN} caracteres.`}
          registration={form.register('newPassword')}
          error={errors.newPassword}
        />
        <Field
          id="confirmation"
          label="Confirme a nova senha"
          type="password"
          autoComplete="new-password"
          registration={form.register('confirmation')}
          error={errors.confirmation}
        />
        <button type="submit" disabled={isSubmitting}>
          Redefinir senha
        </button>
      </form>
    </AuthLayout>
  );
}
