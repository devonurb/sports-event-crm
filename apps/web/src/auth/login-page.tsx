import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { loginRequestSchema } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { Field, FormAlert } from '../lib/fields.js';
import { call, problemMessage } from '../lib/problem.js';
import { AuthLayout } from './auth-layout.js';
import { safeNext } from './safe-next.js';
import { ACCOUNT_QUERY_KEY } from './use-account.js';

type LoginInput = z.input<typeof loginRequestSchema>;
type LoginOutput = z.output<typeof loginRequestSchema>;

export function LoginPage() {
  const client = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<LoginInput, unknown, LoginOutput>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { email: '', password: '' },
  });

  const submit = form.handleSubmit(async (body) => {
    setFailure(null);
    try {
      const { mfaRequired } = await call(client.POST('/api/v1/auth/login', { body }));
      await queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY });
      if (mfaRequired) await navigate(`/verificacao?next=${encodeURIComponent(next)}`);
      else await navigate(next, { replace: true });
    } catch (error) {
      form.resetField('password');
      setFailure(problemMessage(error));
    }
  });

  const { errors, isSubmitting } = form.formState;
  return (
    <AuthLayout
      title="Entrar"
      footer={
        <>
          <Link to="/esqueci-senha">Esqueci minha senha</Link>
          <Link to="/cadastro">Criar conta</Link>
        </>
      }
    >
      <form onSubmit={submit} noValidate>
        <FormAlert message={failure} />
        <Field
          id="email"
          label="E-mail"
          type="email"
          autoComplete="username"
          registration={form.register('email')}
          error={errors.email}
        />
        <Field
          id="password"
          label="Senha"
          type="password"
          autoComplete="current-password"
          registration={form.register('password')}
          error={errors.password}
        />
        <button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </AuthLayout>
  );
}
