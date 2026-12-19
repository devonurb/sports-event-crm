import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { DEFAULT_ROLES, DPA_VERSION } from '@crm/shared-types';
import { account, ok, problem, renderApp } from './harness.js';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), { target: { value } });
const click = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));

const ORG_ID = '0190a000-0000-7000-8000-0000000000a1';
const uuid = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const roleId = (key: string) => uuid(100 + DEFAULT_ROLES.findIndex((r) => r.key === key));
const permsOf = (key: string) => [...DEFAULT_ROLES.find((r) => r.key === key)!.permissions];

const me = (roleKey: string, over: Record<string, unknown> = {}) => ({
  organization: { id: ORG_ID, slug: 'acme', tradeName: 'Acme Corridas', status: 'VERIFIED' },
  membershipId: uuid(1),
  role: { id: roleId(roleKey), key: roleKey, name: roleKey === 'owner' ? 'Proprietário' : roleKey },
  permissions: permsOf(roleKey),
  permissionsNeedingMfa: [],
  eventScope: { all: true },
  mfa: { enabled: true, verifiedAt: null },
  ...over,
});

const roles = () =>
  DEFAULT_ROLES.map((r, i) => ({
    id: roleId(r.key),
    key: r.key,
    name: r.key === 'owner' ? 'Proprietário' : r.key,
    description: null,
    isSystem: true,
    locked: r.key === 'owner',
    eventScopable: r.key === 'checkin',
    permissions: [...r.permissions],
    memberCount: i === 0 ? 1 : 0,
    version: 3,
  }));

const member = (id: number, roleKey: string, over: Record<string, unknown> = {}) => ({
  id: uuid(id),
  status: 'ACTIVE',
  email: `p${id}@exemplo.com`,
  user: { id: uuid(500 + id), fullName: `Pessoa ${id}` },
  role: { id: roleId(roleKey), key: roleKey, name: roleKey === 'owner' ? 'Proprietário' : roleKey },
  allEvents: true,
  eventIds: [],
  inviteExpiresAt: null,
  acceptedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

const signedIn = account({
  mfaEnabled: true,
  organizations: [{ slug: 'acme', name: 'Acme Corridas', role: 'owner', roleName: 'Proprietário' }],
});

describe('criar organização', () => {
  it('exige o aceite do DPA, sugere o endereço e abre o painel da nova organização', async () => {
    const { calls, router } = renderApp('/organizacoes/nova', {
      'GET /account': ok(signedIn),
      'POST /orgs': ok({ slug: 'corre-sp' }, 201),
      'GET /orgs/corre-sp/me': ok(
        me('owner', { organization: { ...me('owner').organization, slug: 'corre-sp' } }),
      ),
    });
    await screen.findByRole('heading', { name: 'Nova organização' });
    type('Razão social', 'Corre SP Eventos Ltda');
    type('CNPJ', '11.222.333/0001-81');
    type('Nome de exibição', 'Corre SP');
    expect((screen.getByLabelText('Endereço') as HTMLInputElement).value).toBe('corre-sp');
    type('E-mail de contato', 'contato@corresp.com');
    click('Criar organização');
    expect(await screen.findByText('Aceite o acordo para continuar.')).toBeTruthy();
    expect(calls.some((c) => c.path === '/orgs')).toBe(false);

    fireEvent.click(screen.getByRole('checkbox', { name: /Acordo de Tratamento de Dados/ }));
    click('Criar organização');
    await waitFor(() => expect(router.state.location.pathname).toBe('/o/corre-sp'));
    expect(calls.find((c) => c.path === '/orgs')?.body).toEqual({
      type: 'COMPANY',
      legalName: 'Corre SP Eventos Ltda',
      tradeName: 'Corre SP',
      document: '11222333000181',
      slug: 'corre-sp',
      contactEmail: 'contato@corresp.com',
      acceptDpa: true,
      dpaVersion: DPA_VERSION,
    });
  });

  it('CNPJ inválido é recusado no cliente; endereço em uso volta no campo', async () => {
    renderApp('/organizacoes/nova', {
      'GET /account': ok(signedIn),
      'POST /orgs': problem(422, 'BUSINESS_RULE', {
        errors: [
          { path: 'slug', code: 'SLUG_TAKEN', message: 'Este endereço já está em uso. Escolha outro.' },
        ],
      }),
    });
    await screen.findByRole('heading', { name: 'Nova organização' });
    type('Razão social', 'Corre SP Eventos Ltda');
    type('CNPJ', '11.222.333/0001-82');
    type('Nome de exibição', 'Corre SP');
    type('E-mail de contato', 'contato@corresp.com');
    fireEvent.click(screen.getByRole('checkbox', { name: /Acordo de Tratamento de Dados/ }));
    click('Criar organização');
    expect(await screen.findByText(/CNPJ inválido/)).toBeTruthy();
    type('CNPJ', '11.222.333/0001-81');
    click('Criar organização');
    expect(await screen.findByText('Este endereço já está em uso. Escolha outro.')).toBeTruthy();
  });
});

describe('painel da organização', () => {
  it('quem não é membro vê só "organização não encontrada"', async () => {
    renderApp('/o/outra', { 'GET /account': ok(signedIn), 'GET /orgs/outra/me': problem(404, 'NOT_FOUND') });
    expect(await screen.findByRole('heading', { name: 'Organização não encontrada' })).toBeTruthy();
  });

  it('o menu segue as permissões (useCan) e avisa das permissões inativas sem MFA', async () => {
    renderApp('/o/acme', {
      'GET /account': ok(signedIn),
      'GET /orgs/acme/me': ok(me('checkin', { permissionsNeedingMfa: ['payouts.manage'] })),
    });
    const nav = await screen.findByRole('navigation', { name: 'Menu da organização' });
    expect(within(nav).getByRole('link', { name: 'Início' })).toBeTruthy();
    expect(within(nav).queryByRole('link', { name: 'Equipe' })).toBeNull();
    expect(screen.getByText(/ficam inativas até você ativar/)).toBeTruthy();
  });

  it('o seletor troca de organização', async () => {
    const two = account({
      organizations: [
        { slug: 'acme', name: 'Acme Corridas', role: 'owner', roleName: 'Proprietário' },
        { slug: 'beta', name: 'Beta Trail', role: 'support', roleName: 'Atendimento' },
      ],
    });
    const { router } = renderApp('/o/acme', {
      'GET /account': ok(two),
      'GET /orgs/acme/me': ok(me('owner')),
      'GET /orgs/beta/me': ok(me('support', { organization: { ...me('owner').organization, slug: 'beta' } })),
    });
    fireEvent.change(await screen.findByLabelText('Organização'), { target: { value: 'beta' } });
    await waitFor(() => expect(router.state.location.pathname).toBe('/o/beta'));
  });
});

describe('equipe', () => {
  const team = () => [
    member(1, 'owner'),
    member(2, 'admin'),
    member(3, 'support'),
    member(4, 'checkin', { status: 'INVITED', user: null, inviteExpiresAt: '2026-12-20T00:00:00.000Z' }),
  ];

  it('Administrador convida com papéis que pode conceder e não mexe no Proprietário nem em si', async () => {
    const { calls } = renderApp('/o/acme/equipe', {
      'GET /account': ok(signedIn),
      'GET /orgs/acme/me': ok(me('admin', { membershipId: uuid(2) })),
      'GET /orgs/acme/members': ok(team()),
      'GET /orgs/acme/roles': ok(roles()),
      'POST /orgs/acme/members/invitations': ok(member(9, 'support', { status: 'INVITED' }), 201),
    });
    await screen.findByRole('heading', { name: 'Equipe' });
    const options = within(screen.getByLabelText('Papel'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).not.toContain('Proprietário');
    expect(options).not.toContain('finance'); // R3: o Administrador não tem as permissões do Financeiro.
    expect(options).toContain('support');

    const rows = screen.getAllByRole('row');
    const ownerRow = rows.find((r) => r.textContent?.includes('Pessoa 1'))!;
    const selfRow = rows.find((r) => r.textContent?.includes('(você)'))!;
    expect(within(ownerRow).queryByRole('button')).toBeNull();
    expect(within(selfRow).queryByRole('button')).toBeNull();
    expect(within(selfRow).queryByRole('combobox')).toBeNull();

    type('E-mail', 'nova@exemplo.com');
    click('Enviar convite');
    expect(await screen.findByText(/Convite enviado para/)).toBeTruthy();
    expect(calls.find((c) => c.path === '/orgs/acme/members/invitations')?.body).toEqual({
      email: 'nova@exemplo.com',
      roleId: roleId('support'),
      allEvents: true,
      eventIds: [],
    });
  });

  it('troca o papel, remove membro e mostra o motivo de uma recusa', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { calls } = renderApp('/o/acme/equipe', {
      'GET /account': ok(signedIn),
      'GET /orgs/acme/me': ok(me('owner')),
      'GET /orgs/acme/members': ok(team()),
      'GET /orgs/acme/roles': ok(roles()),
      [`PATCH /orgs/acme/members/${uuid(3)}`]: ok(member(3, 'checkin')),
      [`DELETE /orgs/acme/members/${uuid(4)}`]: new Response(null, { status: 204 }),
      [`DELETE /orgs/acme/members/${uuid(2)}`]: problem(422, 'BUSINESS_RULE', {
        errors: [
          {
            path: 'roleId',
            code: 'LAST_OWNER',
            message: 'A organização precisa de ao menos um Proprietário ativo.',
          },
        ],
      }),
    });
    fireEvent.change(await screen.findByLabelText('Papel de Pessoa 3'), {
      target: { value: roleId('checkin') },
    });
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ roleId: roleId('checkin') }),
    );
    click('Cancelar convite');
    await waitFor(() => expect(calls.some((c) => c.path === `/orgs/acme/members/${uuid(4)}`)).toBe(true));
    const adminRow = screen.getAllByRole('row').find((r) => r.textContent?.includes('Pessoa 2'))!;
    fireEvent.click(within(adminRow).getByRole('button', { name: 'Remover' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'A organização precisa de ao menos um Proprietário ativo.',
    );
  });
});

describe('papéis', () => {
  it('cria papel só com permissões que tem e edita com If-Match', async () => {
    const custom = {
      ...roles()[1]!,
      id: uuid(300),
      key: 'custom_x',
      name: 'Recepção',
      isSystem: false,
      version: 7,
    };
    const { calls } = renderApp('/o/acme/papeis', {
      'GET /account': ok(signedIn),
      'GET /orgs/acme/me': ok(me('owner')),
      'GET /orgs/acme/roles': ok([...roles(), custom]),
      'POST /orgs/acme/roles': ok(custom, 201),
      [`PATCH /orgs/acme/roles/${uuid(300)}`]: ok({ ...custom, version: 8 }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Novo papel' }));
    type('Nome', 'Recepção');
    fireEvent.click(screen.getByRole('checkbox', { name: /Ver configuração do evento/ }));
    click('Salvar');
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ name: 'Recepção' }),
    );
    expect((calls.find((c) => c.method === 'POST')!.body as { permissions: string[] }).permissions).toEqual([
      'events.read',
    ]);

    const card = (await screen.findByRole('heading', { name: 'Recepção' })).closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Editar' }));
    type('Nome', 'Recepção e kits');
    click('Salvar');
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.ifMatch).toBe('"7"'));
  });

  it('Proprietário não tem edição; sem roles.manage não há botões', async () => {
    renderApp('/o/acme/papeis', {
      'GET /account': ok(signedIn),
      'GET /orgs/acme/me': ok(me('admin')),
      'GET /orgs/acme/roles': ok(roles()),
    });
    await screen.findByRole('heading', { name: 'Papéis e permissões' });
    expect(screen.queryByRole('button', { name: 'Novo papel' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
  });
});

describe('convite', () => {
  const token = `${ORG_ID}.abcdefghijklmnopqrstuvwxyz012345`;

  it('sem sessão guarda o token e pede login; com sessão aceita e abre a organização', async () => {
    window.history.replaceState(null, '', `/convite#token=${token}`);
    renderApp('/convite', { 'GET /account': problem(401, 'UNAUTHENTICATED') });
    expect(await screen.findByRole('link', { name: 'Entrar' })).toBeTruthy();
    expect(sessionStorage.getItem('crm:invitation-token')).toBe(token);
    expect(window.location.hash).toBe('');
    cleanup();

    const { calls, router } = renderApp('/convite', {
      'GET /account': ok(signedIn),
      'POST /account/invitations/accept': ok({ organization: { slug: 'acme', tradeName: 'Acme Corridas' } }),
      'GET /orgs/acme/me': ok(me('support')),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Aceitar convite' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/o/acme'));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ token });
    expect(sessionStorage.getItem('crm:invitation-token')).toBeNull();
  });

  it('convite de outro e-mail ou expirado mostra mensagem clara', async () => {
    sessionStorage.setItem('crm:invitation-token', token);
    renderApp('/convite', {
      'GET /account': ok(signedIn),
      'POST /account/invitations/accept': problem(422, 'TOKEN_INVALID'),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Aceitar convite' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/não é para ana@exemplo.com/);
  });
});
