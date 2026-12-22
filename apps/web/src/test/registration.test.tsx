import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { DEFAULT_ROLES } from '@crm/shared-types';
import { ageToday } from '../public/registration-page.js';
import { account, ok, problem, renderApp } from './harness.js';

vi.mock('qrcode', () => ({ default: { toDataURL: async () => 'data:image/png;base64,AAAA' } }));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- corpo do pedido conferido por partes
type SentBody = Record<string, any>;

const uuid = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const EVENT_ID = uuid(900);
const DIVISION_ID = uuid(901);
const DOC = uuid(991);
const TOKEN = 'T'.repeat(22);
const brl = (amount: number) => ({ amount, currency: 'BRL' });
const byId = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`sem #${id}`);
  return el;
};
const set = (id: string, value: string) => fireEvent.change(byId(id), { target: { value } });
const click = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));
const yearsAgo = (n: number) => {
  const d = new Date();
  return `${d.getFullYear() - n}-01-01`;
};

const publicEvent = {
  id: EVENT_ID,
  slug: 'corrida-da-cidade',
  name: 'Corrida da Cidade',
  description: null,
  sport: { slug: 'road-running', name: 'Corrida de rua' },
  status: 'PUBLISHED',
  timezone: 'America/Sao_Paulo',
  startsAt: '2027-05-16T10:00:00.000Z',
  endsAt: null,
  venue: { name: 'Parque', city: 'Curitiba', state: 'PR', country: 'BR' },
  registrationOpensAt: '2026-12-01T12:00:00.000Z',
  registrationClosesAt: '2027-05-10T23:00:00.000Z',
  situation: 'OPEN',
  sportSexValues: ['M', 'F'],
  organization: { name: 'Acme Corridas' },
  divisions: [
    {
      id: DIVISION_ID,
      name: '10 km',
      entryType: 'INDIVIDUAL',
      availability: 'AVAILABLE',
      batch: { name: '1º lote', price: brl(10000), serviceFee: brl(0), endsAt: null },
      entryCategories: [],
    },
  ],
  documents: [
    { kind: 'REGULATION', title: 'Regulamento', versionId: DOC },
    { kind: 'MINOR_AUTHORIZATION', title: 'Autorização para menores', versionId: uuid(992) },
  ],
};

const form = [
  {
    divisionId: DIVISION_ID,
    fields: [
      {
        key: 'shirtSize',
        label: 'Tamanho da camiseta',
        type: 'SELECT',
        options: ['P', 'M', 'G'],
        required: true,
        dataClass: 'COMMON',
        purpose: 'kit',
      },
    ],
  },
];

const order = (status: 'PENDING' | 'CONFIRMED') => ({
  orderId: uuid(1000),
  publicToken: TOKEN,
  status: status === 'CONFIRMED' ? 'PAID' : 'OPEN',
  expiresAt: status === 'CONFIRMED' ? null : '2027-03-10T13:30:00.000Z',
  paidAt: null,
  event: {
    name: 'Corrida da Cidade',
    slug: 'corrida-da-cidade',
    startsAt: '2027-05-16T10:00:00.000Z',
    timezone: 'America/Sao_Paulo',
  },
  subtotal: brl(10000),
  discount: brl(0),
  serviceFee: brl(0),
  total: brl(10000),
  items: [
    {
      registrationCode: 'CDC-004821',
      status,
      division: '10 km',
      category: 'Geral',
      teamName: null,
      participant: 'Helena P.',
      unitPrice: brl(10000),
      discount: brl(0),
      serviceFee: brl(0),
      total: brl(10000),
      checkinToken: status === 'CONFIRMED' ? 'c'.repeat(22) : null,
      flags: [],
    },
  ],
});

const publicRoutes = {
  'GET /account': problem(401, 'UNAUTHENTICATED'),
  'GET /public/events/corrida-da-cidade': ok(publicEvent),
  'GET /public/events/corrida-da-cidade/form': ok(form),
  'POST /public/events/corrida-da-cidade/quote': ok({
    items: [],
    subtotal: brl(10000),
    discount: brl(0),
    serviceFee: brl(0),
    total: brl(10000),
    coupon: null,
  }),
};

function fillBuyer(birth = yearsAgo(36)) {
  set('rg-buyer-name', 'Helena Prado');
  set('rg-buyer-birth', birth);
  set('rg-buyer-doc', '529.982.247-25');
  set('rg-buyer-email', 'helena@example.com');
}

describe('inscrição pública', () => {
  it('idade de hoje', () => {
    expect(ageToday('2000-06-15', new Date(2026, 5, 14))).toBe(25);
    expect(ageToday('2000-06-15', new Date(2026, 5, 15))).toBe(26);
    expect(ageToday('x')).toBeNull();
  });

  it('a página do evento leva à inscrição', async () => {
    renderApp('/e/corrida-da-cidade', publicRoutes);
    const link = await screen.findByRole('link', { name: 'Inscrever-se' });
    expect(link.getAttribute('href')).toBe('/e/corrida-da-cidade/inscricao');
  });

  it('confere localmente, revisa o valor e cria o pedido para si', async () => {
    const { calls, router } = renderApp('/e/corrida-da-cidade/inscricao', {
      ...publicRoutes,
      'POST /public/events/corrida-da-cidade/orders': ok(order('PENDING'), 201),
      [`GET /public/orders/${TOKEN}`]: ok(order('PENDING')),
    });
    await screen.findByRole('heading', { name: 'Inscrição' });

    click('Revisar inscrição');
    const summary = await screen.findByRole('alert');
    expect(summary.textContent).toContain('Seus dados: informe o nome completo.');
    expect(summary.textContent).toContain('Participante: preencha "Tamanho da camiseta".');
    expect(document.activeElement).toBe(summary);
    expect(calls.some((c) => c.path.endsWith('/quote'))).toBe(false);

    fillBuyer();
    fireEvent.change(screen.getByLabelText('Tamanho da camiseta'), { target: { value: 'M' } });
    fireEvent.click(screen.getByLabelText(/Li e aceito: Regulamento/));
    // Autorização de menores só aparece com criança no pedido.
    expect(screen.queryByLabelText(/Autorização para menores/)).toBeNull();
    click('Revisar inscrição');
    expect(await screen.findByRole('heading', { name: '5. Revisão' })).toBeTruthy();
    click('Confirmar inscrição');

    await waitFor(() => expect(router.state.location.pathname).toBe('/pedido'));
    const sent = calls.find((c) => c.path.endsWith('/orders'))!.body as SentBody;
    expect(sent).toMatchObject({
      buyer: {
        fullName: 'Helena Prado',
        email: 'helena@example.com',
        document: { type: 'CPF', number: '529.982.247-25' },
      },
      items: [{ divisionId: DIVISION_ID, participants: [{ ref: 'self', answers: { shirtSize: 'M' } }] }],
      consents: [{ documentVersionId: DOC, participantRef: 'self', grantedByRef: 'self' }],
      marketingOptIn: false,
    });
    expect(await screen.findByText('CDC-004821')).toBeTruthy();
    expect(screen.getByText(/Vagas reservadas até/)).toBeTruthy();
    expect(sessionStorage.getItem('crm:order-token')).toBe(TOKEN);
  });

  it('sob pico (503) repete com a mesma chave até criar', async () => {
    let n = 0;
    const keys: (string | null)[] = [];
    const { router } = renderApp('/e/corrida-da-cidade/inscricao', {
      ...publicRoutes,
      'POST /public/events/corrida-da-cidade/orders': (c) => {
        keys.push(c.idempotencyKey);
        return ++n === 1
          ? problem(503, 'SERVICE_UNAVAILABLE', {}, { 'Retry-After': '0.01' })
          : ok(order('PENDING'), 201);
      },
      [`GET /public/orders/${TOKEN}`]: ok(order('PENDING')),
    });
    await screen.findByRole('heading', { name: 'Inscrição' });
    fillBuyer();
    fireEvent.change(screen.getByLabelText('Tamanho da camiseta'), { target: { value: 'G' } });
    fireEvent.click(screen.getByLabelText(/Li e aceito: Regulamento/));
    click('Revisar inscrição');
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar inscrição' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/pedido'));
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  it('menor de 12: responsável é o comprador, que aceita também a autorização', async () => {
    const { calls } = renderApp('/e/corrida-da-cidade/inscricao', {
      ...publicRoutes,
      'POST /public/events/corrida-da-cidade/orders': problem(409, 'SOLD_OUT'),
    });
    await screen.findByRole('heading', { name: 'Inscrição' });
    fillBuyer();
    fireEvent.click(screen.getByRole('radio', { name: /Outra/ }));
    const member = document.querySelector('[id^="rg-m"][id$="-name"]')!.id.replace('-name', '');
    set(`${member}-name`, 'Lucas Prado');
    set(`${member}-birth`, yearsAgo(9));
    set(`${member}-doc`, '111.444.777-35');
    expect(screen.getByLabelText(/responsável legal/)).toBeTruthy();
    fireEvent.change(byId(`${member}-rel`), { target: { value: 'PAI' } });
    fireEvent.change(screen.getByLabelText('Tamanho da camiseta'), { target: { value: 'P' } });
    fireEvent.click(screen.getByLabelText(/Li e aceito: Regulamento/));
    fireEvent.click(screen.getByLabelText(/Li e aceito: Autorização para menores/));
    click('Revisar inscrição');
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar inscrição' }));
    expect(await screen.findByText('Não há mais vagas.')).toBeTruthy();
    const sent = calls.find((c) => c.path.endsWith('/orders'))!.body as SentBody;
    expect(sent.items[0].participants[0]).toMatchObject({ guardian: { ref: 'self', relationship: 'PAI' } });
    expect(sent.consents).toEqual([
      { documentVersionId: DOC, participantRef: sent.items[0].participants[0].ref, grantedByRef: 'self' },
      {
        documentVersionId: uuid(992),
        participantRef: sent.items[0].participants[0].ref,
        grantedByRef: 'self',
      },
    ]);
  });

  it('pedido confirmado mostra o QR de credenciamento; sem token, orienta', async () => {
    // O token vem do fragmento real da página (link do e-mail).
    window.history.replaceState(null, '', `/pedido#token=${TOKEN}`);
    renderApp('/pedido', {
      'GET /account': problem(401, 'UNAUTHENTICATED'),
      [`GET /public/orders/${TOKEN}`]: ok(order('CONFIRMED')),
    });
    expect(await screen.findByAltText('QR Code de credenciamento: CDC-004821')).toBeTruthy();
    expect(screen.getByText('Pago')).toBeTruthy();
    cleanup();
    sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    renderApp('/pedido', { 'GET /account': problem(401, 'UNAUTHENTICATED') });
    expect(await screen.findByText(/link do e-mail/)).toBeTruthy();
  });
});

const signedIn = account({
  mfaEnabled: true,
  organizations: [{ slug: 'acme', name: 'Acme Corridas', role: 'owner', roleName: 'Proprietário' }],
});
const me = (roleKey: string) => ({
  organization: { id: uuid(1), slug: 'acme', tradeName: 'Acme Corridas', status: 'VERIFIED' },
  membershipId: uuid(2),
  role: { id: uuid(3), key: roleKey, name: roleKey },
  permissions: [...DEFAULT_ROLES.find((r) => r.key === roleKey)!.permissions],
  permissionsNeedingMfa: [],
  eventScope: { all: true },
  mfa: { enabled: true, verifiedAt: null },
});
const row = {
  id: uuid(2000),
  code: 'CDC-004821',
  status: 'CONFIRMED',
  origin: 'PUBLIC',
  division: { id: DIVISION_ID, name: '10 km' },
  categories: ['Geral'],
  teamName: null,
  flags: [],
  createdAt: '2027-01-10T12:00:00.000Z',
  confirmedAt: '2027-01-10T12:00:00.000Z',
  holders: [
    {
      participantId: uuid(3000),
      role: 'ATHLETE',
      staffRole: null,
      name: 'Helena Prado',
      age: 36,
      document: '***.982.247-**',
    },
  ],
};

describe('inscrições no painel', () => {
  it('credenciamento vê a lista sem exportação; filtro vai para a API', async () => {
    const { calls } = renderApp(`/o/acme/eventos/${EVENT_ID}/inscricoes`, {
      'GET /account': ok(signedIn),
      'GET /orgs/acme/me': ok(me('checkin')),
      [`GET /orgs/acme/events/${EVENT_ID}/registrations`]: new Response(
        JSON.stringify({ data: [row], meta: { requestId: 'r', nextCursor: null } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });
    expect(await screen.findByText('CDC-004821')).toBeTruthy();
    expect(screen.getByText(/36 anos · \*\*\*\.982\.247-\*\*/)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Exportar inscritos confirmados' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Buscar'), { target: { value: 'Helena' } });
    click('Filtrar');
    await waitFor(() => expect(calls.filter((c) => c.path.endsWith('/registrations')).length).toBe(2));
  });

  it('gerente de evento exporta só colunas permitidas', async () => {
    renderApp(`/o/acme/eventos/${EVENT_ID}/inscricoes`, {
      'GET /account': ok(signedIn),
      'GET /orgs/acme/me': ok(me('event_manager')),
      [`GET /orgs/acme/events/${EVENT_ID}/registrations`]: new Response(
        JSON.stringify({ data: [], meta: { requestId: 'r', nextCursor: null } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });
    expect(await screen.findByRole('heading', { name: 'Exportar inscritos confirmados' })).toBeTruthy();
    expect(screen.getByLabelText('E-mail')).toBeTruthy();
  });
});
