import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { account, ok, problem, renderApp } from './harness.js';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), { target: { value } });
const click = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));

describe('login', () => {
  it('valida no cliente antes de chamar a API', async () => {
    const { calls } = renderApp('/entrar', {});
    click('Entrar');
    expect(await screen.findByText('E-mail inválido')).toBeTruthy();
    expect(screen.getByText('Informe a senha')).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('com MFA vai para a verificação e depois para o destino pedido', async () => {
    let mfaDone = false;
    const { calls, router } = renderApp('/entrar?next=%2Fconta', {
      'POST /auth/login': ok({ mfaRequired: true }),
      'GET /account': () => ok(account({ mfaEnabled: true, mfaPending: !mfaDone })),
      'POST /auth/mfa/verify': () => {
        mfaDone = true;
        return ok({ ok: true });
      },
      'GET /account/sessions': ok([]),
    });
    type('E-mail', '  Ana@Exemplo.com ');
    type('Senha', 'senha correta e longa');
    click('Entrar');
    expect(await screen.findByLabelText('Código do aplicativo autenticador')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/verificacao');
    // O e-mail chega normalizado pelo mesmo esquema da API, com o cabeçalho CSRF.
    expect(calls[0]).toMatchObject({ body: { email: 'ana@exemplo.com' }, csrf: 'csrf-token' });

    type('Código do aplicativo autenticador', '123456');
    click('Verificar');
    expect(await screen.findByRole('heading', { name: 'Minha conta' })).toBeTruthy();
    expect(calls.find((c) => c.path === '/auth/mfa/verify')?.body).toEqual({ code: '123456' });
  });

  it('mostra credenciais inválidas e limpa a senha', async () => {
    renderApp('/entrar', { 'POST /auth/login': problem(401, 'INVALID_CREDENTIALS') });
    type('E-mail', 'ana@exemplo.com');
    type('Senha', 'errada');
    click('Entrar');
    expect((await screen.findByRole('alert')).textContent).toBe('E-mail ou senha incorretos.');
    expect((screen.getByLabelText('Senha') as HTMLInputElement).value).toBe('');
  });

  it('mostra o bloqueio com o tempo de espera do Retry-After', async () => {
    renderApp('/entrar', { 'POST /auth/login': problem(429, 'RATE_LIMITED', {}, { 'Retry-After': '240' }) });
    type('E-mail', 'ana@exemplo.com');
    type('Senha', 'qualquer');
    click('Entrar');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Muitas tentativas. Tente novamente em 4 minutos.',
    );
  });

  it('ignora next externo (redirecionamento aberto)', async () => {
    const { router } = renderApp('/entrar?next=%2F%2Fevil.example', {
      'POST /auth/login': ok({ mfaRequired: false }),
      'GET /account': ok(account()),
      'GET /account/sessions': ok([]),
    });
    type('E-mail', 'ana@exemplo.com');
    type('Senha', 'senha correta e longa');
    click('Entrar');
    await waitFor(() => expect(router.state.location.pathname).toBe('/conta'));
  });
});

describe('rotas protegidas', () => {
  it('sem sessão manda para o login guardando o destino', async () => {
    const { router } = renderApp('/conta', { 'GET /account': problem(401, 'UNAUTHENTICATED') });
    await waitFor(() => expect(router.state.location.pathname).toBe('/entrar'));
    expect(router.state.location.search).toBe('?next=%2Fconta');
  });

  it('sessão parcial (MFA pendente) vai para a verificação', async () => {
    const { router } = renderApp('/conta', {
      'GET /account': ok(account({ mfaEnabled: true, mfaPending: true })),
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/verificacao'));
  });
});

describe('cadastro', () => {
  it('leva o erro de senha vazada ao campo', async () => {
    renderApp('/cadastro', {
      'POST /auth/signup': problem(400, 'VALIDATION_FAILED', {
        errors: [{ path: 'password', code: 'PASSWORD_BREACHED', message: 'breached' }],
      }),
    });
    type('Nome completo', 'Ana Souza');
    type('E-mail', 'ana@exemplo.com');
    type('Senha', 'senha vazada famosa');
    click('Criar conta');
    expect(
      await screen.findByText('Esta senha apareceu em vazamentos conhecidos. Escolha outra.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Senha').getAttribute('aria-invalid')).toBe('true');
  });

  it('resposta neutra após o envio', async () => {
    renderApp('/cadastro', { 'POST /auth/signup': ok({ status: 'accepted' }, 202) });
    type('Nome completo', 'Ana Souza');
    type('E-mail', 'ana@exemplo.com');
    type('Senha', 'uma senha bem longa');
    click('Criar conta');
    expect((await screen.findByRole('status')).textContent).toContain(
      'Se o endereço ana@exemplo.com puder ser usado',
    );
  });
});

describe('links de e-mail', () => {
  it('confirma o e-mail com o token do fragmento e o retira da URL', async () => {
    const token = 'a'.repeat(43);
    window.history.replaceState(null, '', `/verificar-email#token=${token}`);
    const { calls } = renderApp('/verificar-email', { 'POST /auth/verify-email': ok({ ok: true }) });
    expect(await screen.findByText('Pronto! Sua conta está ativa.')).toBeTruthy();
    expect(calls.filter((c) => c.path === '/auth/verify-email')).toEqual([
      expect.objectContaining({ body: { token } }),
    ]);
    expect(window.location.hash).toBe('');
  });

  it('token inválido oferece reenvio', async () => {
    window.history.replaceState(null, '', `/verificar-email#token=${'b'.repeat(43)}`);
    renderApp('/verificar-email', { 'POST /auth/verify-email': problem(422, 'TOKEN_INVALID') });
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Este link é inválido ou expirou. Peça um novo.',
    );
    expect(screen.getByRole('button', { name: 'Reenviar' })).toBeTruthy();
  });

  it('redefine a senha e confere a confirmação', async () => {
    const token = 'c'.repeat(43);
    window.history.replaceState(null, '', `/redefinir-senha#token=${token}`);
    const { calls } = renderApp('/redefinir-senha', { 'POST /auth/password/reset': ok({ ok: true }) });
    type('Nova senha', 'nova senha bem longa');
    type('Confirme a nova senha', 'outra coisa qualquer');
    click('Redefinir senha');
    expect(await screen.findByText('As senhas não coincidem')).toBeTruthy();
    type('Confirme a nova senha', 'nova senha bem longa');
    click('Redefinir senha');
    expect(await screen.findByText(/todas as sessões abertas foram encerradas/)).toBeTruthy();
    expect(calls[0]?.body).toEqual({ token, newPassword: 'nova senha bem longa' });
  });
});

describe('conta', () => {
  it('ação sensível pede step-up, verifica o código e repete a ação', async () => {
    let stepped = false;
    const { calls } = renderApp('/conta', {
      'GET /account': ok(account({ mfaEnabled: true })),
      'GET /account/sessions': ok([]),
      'POST /account/mfa/recovery-codes': () =>
        stepped ? ok({ recoveryCodes: ['AAAA-BBBB-CCCC'] }) : problem(401, 'STEP_UP_REQUIRED'),
      'POST /auth/mfa/verify': () => {
        stepped = true;
        return ok({ ok: true });
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Gerar novos códigos de recuperação' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirme sua identidade' });
    expect(dialog).toBeTruthy();
    type('Código de 6 dígitos', '654321');
    click('Confirmar');
    expect(await screen.findByText('AAAA-BBBB-CCCC')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.map((c) => `${c.method} ${c.path}`).filter((c) => c.startsWith('POST'))).toEqual([
      'POST /account/mfa/recovery-codes',
      'POST /auth/mfa/verify',
      'POST /account/mfa/recovery-codes',
    ]);
  });

  it('cancelar o step-up devolve o erro sem repetir', async () => {
    renderApp('/conta', {
      'GET /account': ok(account({ mfaEnabled: true })),
      'GET /account/sessions': ok([]),
      'POST /account/mfa/recovery-codes': problem(401, 'STEP_UP_REQUIRED'),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Gerar novos códigos de recuperação' }));
    await screen.findByRole('dialog');
    click('Cancelar');
    expect((await screen.findByRole('alert')).textContent).toBe('Confirme sua identidade para continuar.');
  });

  it('ativa o MFA e mostra os códigos de recuperação uma vez', async () => {
    renderApp('/conta', {
      'GET /account': ok(account()),
      'GET /account/sessions': ok([]),
      'POST /account/mfa/setup': ok({
        secret: 'JBSWY3DPEHPK3PXP',
        otpauthUri: 'otpauth://totp/CRM:ana?secret=JBSWY3DPEHPK3PXP',
      }),
      'POST /account/mfa/enable': ok({ recoveryCodes: ['1111-2222-3333', '4444-5555-6666'] }),
    });
    click(await screen.findByRole('button', { name: 'Ativar' }).then((b) => b.textContent!));
    expect(await screen.findByText('JBSW Y3DP EHPK 3PXP')).toBeTruthy();
    type('Código do aplicativo', '123456');
    click('Confirmar e ativar');
    expect(await screen.findByText('1111-2222-3333')).toBeTruthy();
    expect(screen.getByText(/não serão mostrados de novo/)).toBeTruthy();
  });

  it('lista sessões e encerra outra', async () => {
    const id = '0190a000-0000-7000-8000-0000000000aa';
    const { calls } = renderApp('/conta', {
      'GET /account': ok(account()),
      'GET /account/sessions': ok([
        {
          id: '0190a000-0000-7000-8000-0000000000bb',
          current: true,
          createdAt: '2026-12-01T10:00:00Z',
          lastSeenAt: '2026-12-14T10:00:00Z',
          ip: '10.0.0.1',
          userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36',
        },
        {
          id,
          current: false,
          createdAt: '2026-12-01T10:00:00Z',
          lastSeenAt: '2026-12-10T10:00:00Z',
          ip: '10.0.0.2',
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1',
        },
      ]),
      [`DELETE /account/sessions/${id}`]: new Response(null, { status: 204 }),
    });
    expect(await screen.findByText('Chrome no Windows')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Encerrar sessão/ })).toHaveLength(1);
    click(/Encerrar sessão: Safari no iOS/);
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
  });

  it('sair encerra a sessão e volta ao login', async () => {
    const { router } = renderApp('/conta', {
      'GET /account': ok(account()),
      'GET /account/sessions': ok([]),
      'POST /auth/logout': ok({ ok: true }),
    });
    click(await screen.findByRole('button', { name: 'Sair' }).then((b) => b.textContent!));
    await waitFor(() => expect(router.state.location.pathname).toBe('/entrar'));
  });
});

vi.stubGlobal('scrollTo', () => undefined);
