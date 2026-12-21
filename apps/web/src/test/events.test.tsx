import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { DEFAULT_ROLES } from '@crm/shared-types';
import { toConditions, fromConditions } from '../events/rule-builder.js';
import { slugify, zonedToIso } from '../events/zoned-time.js';
import { account, ok, problem, renderApp } from './harness.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const uuid = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const EVENT_ID = uuid(900);
const DIVISION_ID = uuid(901);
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

const catalog = [
  {
    slug: 'road-running',
    name: 'Corrida de rua',
    templates: [
      {
        key: 'corrida-5k-10k',
        version: 1,
        name: 'Corrida de rua 5 km e 10 km',
        description: 'Duas distâncias.',
        divisions: [
          { name: '5 km', categories: 28 },
          { name: '10 km', categories: 28 },
        ],
      },
    ],
  },
  { slug: 'other', name: 'Outra modalidade', templates: [] },
];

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
  templateKey: 'corrida-5k-10k@1',
  courtesyLimit: null,
  registrationPaused: false,
  publishedAt: null,
  situation: 'CLOSED',
  version: 1,
  createdAt: '2026-12-20T00:00:00.000Z',
};

const category = (n: number, name: string, group: string, eligibility: unknown, version = 1) => ({
  id: uuid(950 + n),
  kind: 'CLASSIFICATION',
  group,
  name,
  sortOrder: n,
  version: 1,
  currentVersion: { id: uuid(970 + n), version, eligibility, capacity: null, priceOverride: null },
});

const division = {
  id: DIVISION_ID,
  name: '10 km',
  entryType: 'INDIVIDUAL',
  sortOrder: 0,
  capacity: null,
  version: 4,
  currentVersion: {
    id: uuid(902),
    version: 1,
    ageReference: 'EVENT_DATE',
    ageReferenceDate: null,
    eligibility: { fact: 'age', op: 'gte', value: 16 },
    team: null,
  },
  categories: [
    category(1, 'Geral Masculino', 'geral', { fact: 'sportSex', op: 'eq', value: 'M' }),
    category(2, 'Geral Feminino', 'geral', { fact: 'sportSex', op: 'eq', value: 'F' }, 2),
  ],
};

const fields = [
  {
    id: uuid(980),
    key: 'shirtSize',
    label: 'Tamanho da camiseta',
    type: 'SELECT',
    options: ['P', 'M', 'G'],
    required: true,
    dataClass: 'COMMON',
    purpose: 'Separar o kit',
    usableInRules: false,
    divisionId: null,
    sortOrder: 0,
    version: 1,
  },
];

const base = {
  'GET /account': ok(signedIn),
  'GET /orgs/acme/me': ok(me()),
  'GET /catalog/sports': ok(catalog),
  [`GET /orgs/acme/events/${EVENT_ID}`]: ok(event),
  [`GET /orgs/acme/events/${EVENT_ID}/divisions`]: ok([division]),
  [`GET /orgs/acme/events/${EVENT_ID}/form-fields`]: ok(fields),
  [`GET /orgs/acme/events/${EVENT_ID}/structure/check`]: ok({
    blocking: false,
    divisions: [{ id: DIVISION_ID, name: '10 km', blocking: false, issues: [] }],
  }),
  [`GET /orgs/acme/events/${EVENT_ID}/documents`]: ok([]),
  [`GET /orgs/acme/events/${EVENT_ID}/coupons`]: ok([]),
  [`GET /orgs/acme/events/${EVENT_ID}/publication-check`]: ok({ ready: false, missing: [] }),
  [`GET /orgs/acme/events/${EVENT_ID}/divisions/${DIVISION_ID}/batches`]: ok([]),
};

describe('datas no fuso do evento', () => {
  it('converte o horário digitado no fuso do evento, não no do navegador', () => {
    expect(zonedToIso('2027-05-16T07:00', 'America/Sao_Paulo')).toBe('2027-05-16T10:00:00.000Z');
    expect(zonedToIso('2027-05-16T07:00', 'America/Manaus')).toBe('2027-05-16T11:00:00.000Z');
    expect(zonedToIso('2027-05-16T07:00', 'America/Noronha')).toBe('2027-05-16T09:00:00.000Z');
    expect(slugify('Corrida São João 2027!')).toBe('corrida-sao-joao-2027');
  });

  it('o editor simples entende uma condição ou "todas", e o resto vira JSON', () => {
    const leaf = { fact: 'age', op: 'gte', value: 18 };
    expect(toConditions(null)).toEqual([]);
    expect(toConditions(leaf)).toEqual([leaf]);
    expect(toConditions({ all: [leaf, leaf] })).toHaveLength(2);
    expect(toConditions({ any: [leaf] })).toBeNull();
    expect(fromConditions([])).toBeNull();
    expect(fromConditions([leaf])).toEqual(leaf);
  });
});

describe('criar evento por modelo', () => {
  it('envia o modelo, as datas em UTC e abre o evento criado', async () => {
    const { calls, router } = renderApp('/o/acme/eventos/novo', {
      ...base,
      'POST /orgs/acme/events': ok(event, 201),
    });
    await screen.findByRole('heading', { name: 'Novo evento' });
    expect(await screen.findByRole('radio', { name: /Corrida de rua 5 km e 10 km/ })).toHaveProperty(
      'checked',
      true,
    );
    type('Nome do evento', 'Corrida da Cidade');
    expect((screen.getByLabelText('Endereço da página') as HTMLInputElement).value).toBe('corrida-da-cidade');
    type('Largada', '2027-05-16T07:00');
    type('Abertura das inscrições', '2027-01-10T09:00');
    type('Encerramento das inscrições', '2027-05-10T20:00');
    type('Local', 'Parque');
    type('Cidade', 'Curitiba');
    type('UF', 'pr');
    click('Criar evento');
    await waitFor(() => expect(router.state.location.pathname).toBe(`/o/acme/eventos/${EVENT_ID}`));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'Corrida da Cidade',
      slug: 'corrida-da-cidade',
      sportSlug: 'road-running',
      templateKey: 'corrida-5k-10k',
      timezone: 'America/Sao_Paulo',
      startsAt: '2027-05-16T10:00:00.000Z',
      registrationOpensAt: '2027-01-10T12:00:00.000Z',
      registrationClosesAt: '2027-05-10T23:00:00.000Z',
      venue: { name: 'Parque', city: 'Curitiba', state: 'PR', country: 'BR' },
      sportSexValues: ['M', 'F'],
    });
    expect(await screen.findByText('Nenhum problema encontrado.')).toBeTruthy();
  });

  it('endereço em uso volta no campo', async () => {
    renderApp('/o/acme/eventos/novo', {
      ...base,
      'POST /orgs/acme/events': problem(422, 'BUSINESS_RULE', {
        errors: [{ path: 'slug', code: 'SLUG_TAKEN', message: 'Este endereço já está em uso.' }],
      }),
    });
    await screen.findByRole('heading', { name: 'Novo evento' });
    type('Nome do evento', 'Corrida');
    for (const label of ['Largada', 'Abertura das inscrições', 'Encerramento das inscrições'])
      type(label, '2027-05-16T07:00');
    type('Local', 'Parque');
    type('Cidade', 'Curitiba');
    type('UF', 'PR');
    click('Criar evento');
    expect(await screen.findByText('Este endereço já está em uso.')).toBeTruthy();
  });
});

describe('evento: verificação, testar perfil e campos', () => {
  it('testar perfil mostra onde a pessoa cai e por quê', async () => {
    const { calls } = renderApp(`/o/acme/eventos/${EVENT_ID}`, {
      ...base,
      [`POST /orgs/acme/events/${EVENT_ID}/structure/test-profile`]: ok([
        {
          id: DIVISION_ID,
          name: '10 km',
          eligible: false,
          reasons: [
            {
              code: 'NOT_SATISFIED',
              fact: 'age',
              message: 'Idade em 16/05/2027 pelo menos 16 (sua idade: 12)',
            },
          ],
          referenceDate: '2027-05-16',
          categories: [],
        },
      ]),
    });
    await screen.findByRole('heading', { name: 'Testar perfil' });
    type('Data de nascimento', '2015-01-01');
    click('Testar');
    const result = await screen.findByRole('list', { name: 'Resultado' });
    expect(within(result).getByText(/sua idade: 12/)).toBeTruthy();
    expect(calls.find((c) => c.path.endsWith('/test-profile'))?.body).toEqual({
      birthDate: '2015-01-01',
      sportSex: 'M',
      fields: {},
    });
  });

  it('campo de saúde não pode ser marcado para regras', async () => {
    renderApp(`/o/acme/eventos/${EVENT_ID}`, base);
    await screen.findByRole('heading', { name: 'Campos do formulário' });
    click('Novo campo');
    const rules = screen.getByRole('checkbox', { name: /regras de elegibilidade/ }) as HTMLInputElement;
    expect(rules.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('Classe do dado'), { target: { value: 'HEALTH' } });
    await waitFor(() => expect(rules.disabled).toBe(true));
  });

  it('mostra os bloqueios da verificação', async () => {
    renderApp(`/o/acme/eventos/${EVENT_ID}`, {
      ...base,
      [`GET /orgs/acme/events/${EVENT_ID}/structure/check`]: ok({
        blocking: true,
        divisions: [
          {
            id: DIVISION_ID,
            name: '10 km',
            blocking: true,
            issues: [
              { severity: 'BLOCK', code: 'OVERLAP', message: 'Sobreposição em "faixa": M 20-29 e M 25-34.' },
            ],
          },
        ],
      }),
    });
    expect(await screen.findByText(/Sobreposição em "faixa"/)).toBeTruthy();
    expect(screen.getByText('Bloqueia')).toBeTruthy();
  });
});

describe('editor de divisão', () => {
  it('Quem pode: edita a regra e salva com If-Match', async () => {
    const { calls } = renderApp(`/o/acme/eventos/${EVENT_ID}/divisoes/${DIVISION_ID}`, {
      ...base,
      [`PATCH /orgs/acme/events/${EVENT_ID}/divisions/${DIVISION_ID}`]: ok(division),
    });
    await screen.findByRole('heading', { name: '10 km' });
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Quem pode',
      'Categorias',
      'Vagas e preço',
    ]);
    fireEvent.change(screen.getByLabelText('Valor'), { target: { value: '18' } });
    click('Adicionar condição');
    fireEvent.change(screen.getByLabelText('Dado da condição 2'), { target: { value: 'sportSex' } });
    click('Salvar regra');
    await screen.findByText('Regra salva.');
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch?.ifMatch).toBe('"4"');
    expect(patch?.body).toEqual({
      eligibility: {
        all: [
          { fact: 'age', op: 'gte', value: 18 },
          { fact: 'sportSex', op: 'eq', value: 'M' },
        ],
      },
      ageReference: 'EVENT_DATE',
    });
  });

  it('Categorias: lista por grupo, mostra a versão e gera faixas com prévia', async () => {
    const { calls } = renderApp(`/o/acme/eventos/${EVENT_ID}/divisoes/${DIVISION_ID}`, {
      ...base,
      [`POST /orgs/acme/events/${EVENT_ID}/divisions/${DIVISION_ID}/categories/generate`]: (call) =>
        ok({
          categories: ['M 20-24', 'F 20-24'].map((name) => ({
            kind: 'CLASSIFICATION',
            group: 'faixa',
            name,
            eligibility: {},
          })),
          committed: (call.body as { commit: boolean }).commit,
        }),
    });
    await screen.findByRole('heading', { name: '10 km' });
    fireEvent.click(screen.getByRole('tab', { name: 'Categorias' }));
    expect(screen.getByRole('heading', { name: 'Classificação: geral' })).toBeTruthy();
    expect(screen.getByText('Sexo esportivo = F')).toBeTruthy();
    expect(screen.getByText('v2')).toBeTruthy();
    click('Ver prévia');
    expect(await screen.findByText('M 20-24 · F 20-24')).toBeTruthy();
    click('Criar 2 categorias');
    await waitFor(() => expect(calls.filter((c) => c.path.endsWith('/generate'))).toHaveLength(2));
    expect(
      calls.filter((c) => c.path.endsWith('/generate')).map((c) => (c.body as { commit: boolean }).commit),
    ).toEqual([false, true]);
    expect(calls.find((c) => c.path.endsWith('/generate'))?.body).toMatchObject({
      generator: {
        type: 'ageBands',
        group: 'faixa',
        from: 20,
        to: 79,
        step: 5,
        sexes: ['M', 'F'],
        openEndedFrom: 80,
      },
    });
  });

  it('Vagas e preço: salva as vagas da divisão', async () => {
    const { calls } = renderApp(`/o/acme/eventos/${EVENT_ID}/divisoes/${DIVISION_ID}`, {
      ...base,
      [`PATCH /orgs/acme/events/${EVENT_ID}/divisions/${DIVISION_ID}`]: ok({ ...division, capacity: 500 }),
    });
    await screen.findByRole('heading', { name: '10 km' });
    fireEvent.click(screen.getByRole('tab', { name: 'Vagas e preço' }));
    type('Vagas da divisão', '500');
    click('Salvar vagas');
    await screen.findByText('Vagas salvas.');
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ capacity: 500 });
    expect(screen.getByText('Nenhum lote ainda.')).toBeTruthy();
  });
});
