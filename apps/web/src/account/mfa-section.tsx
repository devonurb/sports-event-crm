import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import type { z } from 'zod';
import { mfaEnableRequestSchema } from '@crm/validation';

type MfaEnableRequest = z.infer<typeof mfaEnableRequestSchema>;
import { useApi } from '../lib/api-context.js';
import { Field, FormAlert } from '../lib/fields.js';
import { call, problemMessage } from '../lib/problem.js';
import { ACCOUNT_QUERY_KEY } from '../auth/use-account.js';
import { RecoveryCodes } from './recovery-codes.js';

type Stage =
  | { kind: 'idle' }
  | { kind: 'setup'; secret: string; otpauthUri: string }
  | { kind: 'codes'; codes: string[] };

export function MfaSection({ mfaEnabled }: { mfaEnabled: boolean }) {
  const client = useApi();
  const queryClient = useQueryClient();
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<void>) => {
    setFailure(null);
    setBusy(true);
    try {
      await action();
    } catch (error) {
      setFailure(problemMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const startSetup = () =>
    run(async () => {
      const data = await call(client.POST('/api/v1/account/mfa/setup'));
      setStage({ kind: 'setup', ...data });
    });

  // Step-up (401 STEP_UP_REQUIRED) é tratado pelo cliente HTTP, que abre o diálogo e repete a ação.
  const regenerate = () =>
    run(async () => {
      const { recoveryCodes } = await call(client.POST('/api/v1/account/mfa/recovery-codes'));
      setStage({ kind: 'codes', codes: recoveryCodes });
    });

  const disable = () =>
    run(async () => {
      if (
        !window.confirm('Desativar a verificação em duas etapas deixa sua conta menos protegida. Continuar?')
      )
        return;
      await call(client.DELETE('/api/v1/account/mfa'));
      await queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY });
    });

  return (
    <section aria-labelledby="mfa-title" className="card">
      <h2 id="mfa-title">Verificação em duas etapas</h2>
      <FormAlert message={failure} />
      {stage.kind === 'codes' ? (
        <RecoveryCodes
          codes={stage.codes}
          onDone={() => {
            setStage({ kind: 'idle' });
            void queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY });
          }}
        />
      ) : stage.kind === 'setup' ? (
        <MfaSetup
          secret={stage.secret}
          otpauthUri={stage.otpauthUri}
          onEnabled={(codes) => setStage({ kind: 'codes', codes })}
          onCancel={() => setStage({ kind: 'idle' })}
        />
      ) : mfaEnabled ? (
        <>
          <p>
            <span className="badge ok">Ativa</span> Pedimos um código do aplicativo autenticador ao entrar e
            antes de ações sensíveis.
          </p>
          <div className="actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => void regenerate()}>
              Gerar novos códigos de recuperação
            </button>
            <button type="button" className="danger" disabled={busy} onClick={() => void disable()}>
              Desativar
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            <span className="badge warn">Inativa</span> Proteja sua conta com um aplicativo autenticador.
            Ações administrativas exigem esta proteção.
          </p>
          <button type="button" disabled={busy} onClick={() => void startSetup()}>
            Ativar
          </button>
        </>
      )}
    </section>
  );
}

function MfaSetup({
  secret,
  otpauthUri,
  onEnabled,
  onCancel,
}: {
  secret: string;
  otpauthUri: string;
  onEnabled: (codes: string[]) => void;
  onCancel: () => void;
}) {
  const client = useApi();
  const [qr, setQr] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<MfaEnableRequest>({
    resolver: zodResolver(mfaEnableRequestSchema),
    defaultValues: { code: '' },
  });

  useEffect(() => {
    let alive = true;
    // Gerado no navegador: o segredo não sai para nenhum serviço de QR.
    QRCode.toDataURL(otpauthUri, { margin: 1, width: 200 })
      .then((url) => alive && setQr(url))
      .catch(() => alive && setQr(null));
    return () => {
      alive = false;
    };
  }, [otpauthUri]);

  const submit = form.handleSubmit(async (body) => {
    setFailure(null);
    try {
      const { recoveryCodes } = await call(client.POST('/api/v1/account/mfa/enable', { body }));
      onEnabled(recoveryCodes);
    } catch (error) {
      form.resetField('code');
      setFailure(problemMessage(error));
    }
  });

  return (
    <div>
      <ol>
        <li>Abra seu aplicativo autenticador e escaneie o QR code.</li>
        <li>Digite o código de 6 dígitos que aparecer.</li>
      </ol>
      {qr && (
        <img src={qr} alt="QR code para configurar o aplicativo autenticador" width={200} height={200} />
      )}
      <p>
        Não consegue escanear? Digite esta chave:{' '}
        <code className="secret">{secret.replace(/(.{4})/g, '$1 ').trim()}</code>
      </p>
      <form onSubmit={submit} noValidate>
        <FormAlert message={failure} />
        <Field
          id="mfa-enable-code"
          label="Código do aplicativo"
          inputMode="numeric"
          autoComplete="one-time-code"
          registration={form.register('code')}
          error={form.formState.errors.code}
        />
        <div className="actions">
          <button type="submit" disabled={form.formState.isSubmitting}>
            Confirmar e ativar
          </button>
          <button type="button" className="secondary" onClick={onCancel}>
            Cancelar
          </button>
        </div>
      </form>
    </div>
  );
}
