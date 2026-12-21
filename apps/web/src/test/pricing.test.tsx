import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { DEFAULT_ROLES } from '@crm/shared-types';
import { parseReais } from '../events/use-pricing.js';
import { account, ok, problem, renderApp } from './harness.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const uuid = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const EVENT_ID = uuid(900);
const DIVISION_ID = uuid(901);
const brl = (amount: number) => ({ amount, currency: 'BRL' });
const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));

const signedIn = account({
  mfaEnabled: true,
  organizations: [{ slug: 'acme', name: 'Acme Corridas', role: 'owner', roleName: 'Proprietário' }],
});
const me = (roleKey = 'owner') => ({
  organization: { id: uuid(1), slug: 'acme', tradeName: 'Acme Corridas', status: 'VERIFIED' },
  membershipId: uuid(2),
  role: { id: uuid(3), key: roleKey, name: roleKey },
  permissions: [...DEFAULT_ROLES.find((r) => r.key === roleKey)!.permissions],
  permissionsNeedingMfa: [],
  eventScope: { all: true },
  mfa: { enabled: true, verifiedAt: null },
});

const event = {
  id: EVENT_ID,
  slug: 'corrida-da-cidade',
  name: 'Corrida da Cidade',
  description: null,
  sport: { slug: 'road-running', name: 'Corrida de rua' },
  status: 'DRAFT',
  timezone: 'America/Sao_Paulo',
  startsAt: '2027-05-16T10:00:00.000Z',
  endsAt: null,
  venue: { name: 'Parque', city: 'Curitiba', state: 'PR', country: 'BR' },
  registrationOpensAt: '2027-01-10T12:00:00.000Z',
  registrationClosesAt: '2027-05-10T23:00:00.000Z',
  capacity: null,
  sportSexValues: ['M', 'F'],
  templateKey: null,
  courtesyLimit: null,
  registrationPaused: false,
  publishedAt: null,
  situation: 'CLOSED',
  version: 3,
  createdAt: '2026-12-20T00:00:00.000Z',
};

const division = {
  id: DIVISION_ID,
  name: '10 km',
  entryType: 'INDIVIDUAL',
  sortOrder: 0,
  capacity: null,
  version: 1,
  currentVersion: {
    id: uuid(902),
    version: 1,
    ageReference: 'EVENT_DATE',
    ageReferenceDate: null,
    eligibility: null,
    team: null,
  },
  categories: [],
};

const panel = (over: Record<string, Response> = {}): Record<string, Response> => ({
  'GET /account': ok(signedIn),
  'GET /orgs/acme/me': ok(me()),
  [`GET /orgs/acme/events/${EVENT_ID}`]: ok(event),
  [`GET /orgs/acme/events/${EVENT_ID}/divisions`]: ok([division]),
  [`GET /orgs/acme/events/${EVENT_ID}/form-fields`]: ok([]),
  [`GET /orgs/acme/events/${EVENT_ID}/structure/check`]: ok({ blocking: false, divisions: [] }),
  [`GET /orgs/acme/events/${EVENT_ID}/documents`]: ok([]),
  [`GET /orgs/acme/events/${EVENT_ID}/coupons`]: ok([]),
  [`GET /orgs/acme/events/${EVENT_ID}/divisions/${DIVISION_ID}/batches`]: ok([]),
  [`GET /orgs/acme/events/${EVENT_ID}/publication-check`]: ok({
    ready: false,
    missing: [
      { code: 'MISSING_BATCH', message: 'Crie ao menos um lote ativo (preço zero vale como gratuito).' },
      { code: 'MISSING_REGULATION', message: 'Publique o regulamento do evento.' },
    ],
  }),
  ...over,
});

describe('valores em reais', () => {
  it('lê o que a pessoa digita', () => {
    expect(parseReais('89,90')).toBe(8990);
    expect(parseReais('1.234,5')).toBe(123450);
    expect(parseReais('0')).toBe(0);
    expect(parseReais('12,345')).toBeNull();
    expect(parseReais('abc')).toBeNull();
  });
});

describe('publicação no painel', () => {
  it('lista o que falta e não deixa publicar', async () => {
    renderApp(`/o/acme/eventos/${EVENT_ID}`, panel());
    const missing = await screen.findByRole('list', { name: 'Pendências para publicar' });
    expect(within(missing).getByText(/regulamento/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Publicar evento' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('publica com If-Match quando está tudo pronto', async () => {
    const { calls } = renderApp(`/o/acme/eventos/${EVENT_ID}`, {
      ...panel(),
      [`GET /orgs/acme/events/${EVENT_ID}/publication-check`]: ok({ ready: true, missing: [] }),
      [`POST /orgs/acme/events/${EVENT_ID}/publish`]: ok({
        ...event,
        status: 'PUBLISHED',
        situation: 'NOT_OPEN',
      }),
    });
    const button = await screen.findByRole('button', { name: 'Publicar evento' });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/publish'))).toBeTruthy());
    expect(calls.find((c) => c.path.endsWith('/publish'))?.ifMatch).toBe('"3"');
  });

  it('evento publicado pode pausar', async () => {
    const { calls } = renderApp(`/o/acme/eventos/${EVENT_ID}`, {
      ...panel(),
      [`GET /orgs/acme/events/${EVENT_ID}`]: ok({ ...event, status: 'PUBLISHED', situation: 'OPEN' }),
      [`POST /orgs/acme/events/${EVENT_ID}/pause`]: ok({
        ...event,
        status: 'PUBLISHED',
        registrationPaused: true,
      }),
    });
    await screen.findByText('Inscrições abertas');
    click('Pausar inscrições');
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/pause'))?.ifMatch).toBe('"3"'));
  });

  it('cria cupom percentual em pontos-base e mostra o motivo da recusa', async () => {
    const { calls } = renderApp(`/o/acme/eventos/${EVENT_ID}`, {
      ...panel(),
      [`POST /orgs/acme/events/${EVENT_ID}/coupons`]: problem(422, 'BUSINESS_RULE', {
        errors: [
          { path: 'code', code: 'CODE_TAKEN', message: 'Já existe um cupom com este código neste evento.' },
        ],
      }),
    });
    await screen.findByRole('heading', { name: 'Cupons' });
    type('Código', 'amigos10');
    type('Desconto (%)', '12,5');
    click('Criar cupom');
    expect(await screen.findByText(/Já existe um cupom/)).toBeTruthy();
    expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/coupons'))?.body).toEqual({
      code: 'AMIGOS10',
      type: 'PERCENT',
      value: 1250,
    });
  });

  it('documento novo vai com o texto em Markdown', async () => {
    const { calls } = renderApp(`/o/acme/eventos/${EVENT_ID}`, {
      ...panel(),
      [`POST /orgs/acme/events/${EVENT_ID}/documents`]: ok(
        {
          id: uuid(990),
          kind: 'REGULATION',
          title: 'Regulamento',
          currentVersion: {
            id: uuid(991),
            version: 1,
            contentHash: 'a'.repeat(64),
            publishedAt: '2026-12-21T00:00:00Z',
          },
          versions: [],
        },
        201,
      ),
    });
    await screen.findByRole('heading', { name: 'Documentos' });
    type('Texto (Markdown)', '# Regulamento\n\nA largada é às 7h em ponto.');
    click('Publicar documento');
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith('/documents') && c.method === 'POST')).toBeTruthy(),
    );
    expect(calls.find((c) => c.path.endsWith('/documents') && c.method === 'POST')?.body).toEqual({
      kind: 'REGULATION',
      title: 'Regulamento',
      bodyMarkdown: '# Regulamento\n\nA largada é às 7h em ponto.',
    });
  });

  it('lote novo vai em centavos, com a data no fuso do evento', async () => {
    const { calls } = renderApp(`/o/acme/eventos/${EVENT_ID}/divisoes/${DIVISION_ID}`, {
      ...panel(),
      [`POST /orgs/acme/events/${EVENT_ID}/divisions/${DIVISION_ID}/batches`]: ok({}, 201),
    });
    await screen.findByRole('heading', { name: '10 km' });
    fireEvent.click(screen.getByRole('tab', { name: 'Vagas e preço' }));
    type('Nome do lote', '1º lote');
    type('Preço (R$)', '89,90');
    type('Quantidade', '200');
    type('Vale até', '2027-02-28T23:59');
    click('Adicionar lote');
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith('/batches') && c.method === 'POST')).toBeTruthy(),
    );
    expect(calls.find((c) => c.path.endsWith('/batches') && c.method === 'POST')?.body).toEqual({
      name: '1º lote',
      price: brl(8990),
      quantity: 200,
      endsAt: '2027-03-01T02:59:00.000Z',
      sortOrder: 0,
    });
  });
});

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
      availability: 'FEW_LEFT',
      batch: { name: '1º lote', price: brl(9999), serviceFee: brl(300), endsAt: null },
      entryCategories: [],
    },
    {
      id: uuid(903),
      name: '5 km',
      entryType: 'INDIVIDUAL',
      availability: 'SOLD_OUT',
      batch: null,
      entryCategories: [],
    },
  ],
  documents: [{ kind: 'REGULATION', title: 'Regulamento', versionId: uuid(991) }],
};

describe('página pública do evento', () => {
  it('mostra faixas de vagas e preço sem login, e calcula com cupom', async () => {
    const { calls } = renderApp('/e/corrida-da-cidade', {
      'GET /account': problem(401, 'UNAUTHENTICATED'),
      'GET /public/events/corrida-da-cidade': ok(publicEvent),
      [`GET /public/documents/${uuid(991)}`]: ok({
        id: uuid(991),
        version: 1,
        contentHash: 'b'.repeat(64),
        publishedAt: '2026-12-21T00:00:00Z',
        documentId: uuid(990),
        kind: 'REGULATION',
        title: 'Regulamento',
        bodyMarkdown: 'A largada é às 7h.',
      }),
      'POST /public/events/corrida-da-cidade/quote': ok({
        items: [],
        subtotal: brl(9999),
        discount: brl(999),
        serviceFee: brl(300),
        total: brl(9300),
        coupon: { code: 'AMIGOS10', applied: true },
      }),
    });
    await screen.findByRole('heading', { name: 'Corrida da Cidade' });
    const table = screen.getByRole('table', { name: 'Divisões' });
    expect(within(table).getByText('Últimas vagas')).toBeTruthy();
    expect(within(table).getByText('Esgotado')).toBeTruthy();
    expect(document.title).toContain('Corrida da Cidade');

    click('Regulamento');
    expect(await screen.findByText('A largada é às 7h.')).toBeTruthy();

    type('Cupom', 'amigos10');
    click('Calcular');
    expect(await screen.findByText(/93,00/)).toBeTruthy();
    expect(calls.find((c) => c.path.endsWith('/quote'))?.body).toEqual({
      items: [{ divisionId: DIVISION_ID }],
      couponCode: 'AMIGOS10',
    });
  });

  it('evento inexistente', async () => {
    renderApp('/e/nao-existe', {
      'GET /account': problem(401, 'UNAUTHENTICATED'),
      'GET /public/events/nao-existe': problem(404, 'NOT_FOUND'),
    });
    expect(await screen.findByRole('heading', { name: 'Evento não encontrado' })).toBeTruthy();
  });
});
