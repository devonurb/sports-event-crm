import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useApi } from '../lib/api-context.js';
import { Field, FormAlert } from '../lib/fields.js';
import { ApiProblem, call, problemMessage } from '../lib/problem.js';
import { AuthLayout } from './auth-layout.js';
import { safeNext } from './safe-next.js';
import { ACCOUNT_QUERY_KEY, useAccount } from './use-account.js';

interface ChallengeForm {
  value: string;
}

/** Segunda etapa do login: código TOTP ou código de recuperação (sessão parcial, 10 min). */
export function MfaChallengePage() {
  const client = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const account = useAccount();
  const [useRecovery, setUseRecovery] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<ChallengeForm>({ defaultValues: { value: '' } });

  if (account.isPending) return <p role="status">Carregando…</p>;
  if (!account.data) return <Navigate to="/entrar" replace />;
  if (!account.data.mfaPending) return <Navigate to={next} replace />;

  const submit = form.handleSubmit(async ({ value }) => {
    setFailure(null);
    const trimmed = value.trim();
    if (!useRecovery && !/^\d{6}$/.test(trimmed)) {
      form.setError('value', { message: 'Informe os 6 dígitos' });
      return;
    }
    if (useRecovery && trimmed.length < 8) {
      form.setError('value', { message: 'Informe um código de recuperação' });
      return;
    }
    try {
      await call(
        client.POST('/api/v1/auth/mfa/verify', {
          body: useRecovery ? { recoveryCode: trimmed } : { code: trimmed },
        }),
      );
      await queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY });
      await navigate(next, { replace: true });
    } catch (error) {
      form.resetField('value');
      // Sessão parcial expirou: recomeça o login.
      if (error instanceof ApiProblem && error.status === 401 && error.code === 'UNAUTHENTICATED') {
        await queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY });
        await navigate('/entrar', { replace: true });
        return;
      }
      setFailure(problemMessage(error));
    }
  });

  return (
    <AuthLayout title="Verificação em duas etapas">
      <form onSubmit={submit} noValidate>
        <FormAlert message={failure} />
        {useRecovery ? (
          <Field
            key="recovery"
            id="mfa-value"
            label="Código de recuperação"
            autoComplete="off"
            hint="Cada código de recuperação só pode ser usado uma vez."
            registration={form.register('value')}
            error={form.formState.errors.value}
          />
        ) : (
          <Field
            key="totp"
            id="mfa-value"
            label="Código do aplicativo autenticador"
            inputMode="numeric"
            autoComplete="one-time-code"
            registration={form.register('value')}
            error={form.formState.errors.value}
          />
        )}
        <button type="submit" disabled={form.formState.isSubmitting}>
          Verificar
        </button>
        <button
          type="button"
          className="link"
          onClick={() => {
            setUseRecovery((v) => !v);
            form.reset({ value: '' });
            setFailure(null);
          }}
        >
          {useRecovery ? 'Usar o aplicativo autenticador' : 'Usar um código de recuperação'}
        </button>
      </form>
    </AuthLayout>
  );
}
