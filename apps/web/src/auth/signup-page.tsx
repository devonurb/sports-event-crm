import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router';
import type { z } from 'zod';
import { PASSWORD_MIN, signupRequestSchema } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { Field, FormAlert } from '../lib/fields.js';
import { applyFieldErrors, call, problemMessage } from '../lib/problem.js';
import { AuthLayout } from './auth-layout.js';

type SignupInput = z.input<typeof signupRequestSchema>;
type SignupOutput = z.output<typeof signupRequestSchema>;

export function SignupPage() {
  const client = useApi();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<SignupInput, unknown, SignupOutput>({
    resolver: zodResolver(signupRequestSchema),
    defaultValues: { fullName: '', email: '', password: '' },
  });

  const submit = form.handleSubmit(async (body) => {
    setFailure(null);
    try {
      await call(client.POST('/api/v1/auth/signup', { body }));
      setSentTo(body.email);
    } catch (error) {
      if (!applyFieldErrors(error, form.setError, ['fullName', 'email', 'password']))
        setFailure(problemMessage(error));
    }
  });

  if (sentTo) {
    // A resposta é a mesma se o e-mail já existir (SECURITY §7.1): a mensagem não confirma nada.
    return (
      <AuthLayout title="Confira seu e-mail" footer={<Link to="/entrar">Ir para o login</Link>}>
        <p role="status">
          Se o endereço <strong>{sentTo}</strong> puder ser usado, você receberá um link para confirmar a
          conta. O link vale por 24 horas.
        </p>
      </AuthLayout>
    );
  }

  const { errors, isSubmitting } = form.formState;
  return (
    <AuthLayout title="Criar conta" footer={<Link to="/entrar">Já tenho conta</Link>}>
      <form onSubmit={submit} noValidate>
        <FormAlert message={failure} />
        <Field
          id="fullName"
          label="Nome completo"
          autoComplete="name"
          registration={form.register('fullName')}
          error={errors.fullName}
        />
        <Field
          id="email"
          label="E-mail"
          type="email"
          autoComplete="email"
          registration={form.register('email')}
          error={errors.email}
        />
        <Field
          id="password"
          label="Senha"
          type="password"
          autoComplete="new-password"
          hint={`Pelo menos ${PASSWORD_MIN} caracteres. Frases longas são mais fáceis de lembrar.`}
          registration={form.register('password')}
          error={errors.password}
        />
        <button type="submit" disabled={isSubmitting}>
          Criar conta
        </button>
      </form>
    </AuthLayout>
  );
}
