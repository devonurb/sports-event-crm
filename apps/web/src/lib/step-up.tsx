import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useApi } from './api-context.js';
import { call, problemMessage } from './problem.js';

/**
 * Ponte entre o cliente HTTP (criado fora do React) e o diálogo de step-up. O cliente chama `request()` quando
 * recebe `401 STEP_UP_REQUIRED`; o diálogo resolve `true` depois de `POST /auth/mfa/verify` ou `false` se a pessoa
 * cancelar.
 */
export interface StepUpBridge {
  handler: (() => Promise<boolean>) | null;
  request(): Promise<boolean>;
}

export function createStepUpBridge(): StepUpBridge {
  return {
    handler: null,
    request() {
      return this.handler ? this.handler() : Promise.resolve(false);
    },
  };
}

const StepUpContext = createContext<StepUpBridge | null>(null);
export const useStepUpBridge = () => useContext(StepUpContext);

const stepUpSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Informe os 6 dígitos do aplicativo'),
});
type StepUpForm = z.infer<typeof stepUpSchema>;

export function StepUpProvider({ bridge, children }: { bridge: StepUpBridge; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pending = useRef<((ok: boolean) => void) | null>(null);

  const finish = useCallback((ok: boolean) => {
    pending.current?.(ok);
    pending.current = null;
    setOpen(false);
  }, []);

  useEffect(() => {
    bridge.handler = () =>
      new Promise<boolean>((resolve) => {
        // Pedido novo enquanto outro está aberto: o anterior desiste.
        pending.current?.(false);
        pending.current = resolve;
        setOpen(true);
      });
    return () => {
      bridge.handler = null;
      pending.current?.(false);
    };
  }, [bridge]);

  return (
    <StepUpContext.Provider value={bridge}>
      {children}
      {open && <StepUpDialog onDone={finish} />}
    </StepUpContext.Provider>
  );
}

function StepUpDialog({ onDone }: { onDone: (ok: boolean) => void }) {
  const client = useApi();
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<StepUpForm>({ resolver: zodResolver(stepUpSchema), defaultValues: { code: '' } });

  const submit = form.handleSubmit(async ({ code }) => {
    setFailure(null);
    try {
      await call(client.POST('/api/v1/auth/mfa/verify', { body: { code } }));
      onDone(true);
    } catch (error) {
      setFailure(problemMessage(error));
    }
  });

  return (
    <div className="dialog-backdrop">
      <div role="dialog" aria-modal="true" aria-labelledby="step-up-title" className="dialog">
        <h2 id="step-up-title">Confirme sua identidade</h2>
        <p>Esta ação é sensível. Digite o código atual do seu aplicativo autenticador.</p>
        <form onSubmit={submit} noValidate>
          <label htmlFor="step-up-code">Código de 6 dígitos</label>
          <input
            id="step-up-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            aria-invalid={!!form.formState.errors.code}
            aria-describedby={form.formState.errors.code ? 'step-up-code-error' : undefined}
            {...form.register('code')}
          />
          {form.formState.errors.code && (
            <p id="step-up-code-error" className="field-error">
              {form.formState.errors.code.message}
            </p>
          )}
          {failure && <p role="alert">{failure}</p>}
          <div className="actions">
            <button type="submit" disabled={form.formState.isSubmitting}>
              Confirmar
            </button>
            <button type="button" className="secondary" onClick={() => onDone(false)}>
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
