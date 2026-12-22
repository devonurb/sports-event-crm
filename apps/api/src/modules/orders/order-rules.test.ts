import type { CreateOrderRequest } from '@crm/validation';
import { describe, expect, it } from 'vitest';
import { csvCell } from './csv';
import {
  checkConsents,
  maskDocument,
  registrationCode,
  resolveGuardians,
  resolvePeople,
  shortName,
  validateAnswers,
  type FormFieldDef,
  type RequiredDocument,
} from './order-rules';

const TODAY = '2026-12-22';
const doc = (n: string) => ({ type: 'PASSPORT' as const, number: n });
const adult = {
  fullName: 'Maria Souza',
  birthDate: '1984-03-02',
  email: 'm@example.com',
  document: doc('AB12345'),
};
const child = { fullName: 'Bia Souza', birthDate: '2017-05-01', document: doc('CD12345') };
const teen = { fullName: 'Lucas Souza', birthDate: '2012-08-20', document: doc('EF12345') };

const request = (
  items: CreateOrderRequest['items'],
  extra: Partial<CreateOrderRequest> = {},
): CreateOrderRequest => ({
  buyer: adult,
  items,
  consents: [],
  marketingOptIn: false,
  paymentMethodHint: 'PIX',
  ...extra,
});
const DIV = '01934f1e-0000-7000-8000-000000000001';
const codes = (errors: { code: string }[]) => errors.map((e) => e.code);

describe('pessoas e responsáveis', () => {
  it('resolve refs, recusa referência sem dados, dados conflitantes e documento repetido', () => {
    const ok = resolvePeople(
      request([{ divisionId: DIV, participants: [{ ref: 'self' }, { ref: 'p2', person: teen }] }]),
      TODAY,
    );
    expect(ok.errors).toEqual([]);
    expect(ok.people.get('p2')!.age).toBe(14);

    const bad = resolvePeople(
      request([
        { divisionId: DIV, participants: [{ ref: 'p3' }, { ref: 'p2', person: teen }] },
        { divisionId: DIV, participants: [{ ref: 'p2', person: { ...teen, fullName: 'Outro Nome' } }] },
        { divisionId: DIV, participants: [{ ref: 'p4', person: { ...child, document: adult.document } }] },
      ]),
      TODAY,
    );
    expect(codes(bad.errors).sort()).toEqual(['DOCUMENT_REPEATED', 'REF_CONFLICT', 'REF_UNKNOWN']);
  });

  it('comprador precisa ser maior; menor precisa de responsável maior do pedido', () => {
    expect(
      codes(resolvePeople(request([], { buyer: { ...teen, email: 't@example.com' } }), TODAY).errors),
    ).toContain('BUYER_MINOR');
    const req = request([
      { divisionId: DIV, participants: [{ ref: 'p2', person: teen }] },
      {
        divisionId: DIV,
        participants: [{ ref: 'p3', person: child, guardian: { ref: 'p2', relationship: 'OUTRO' } }],
      },
    ]);
    const { people } = resolvePeople(req, TODAY);
    expect(codes(resolveGuardians(req, people).errors).sort()).toEqual([
      'GUARDIAN_INVALID',
      'GUARDIAN_REQUIRED',
      'GUARDIAN_REQUIRED',
    ]);

    // O responsável declarado em um item vale para o mesmo menor em outro item.
    const twice = request([
      { divisionId: DIV, participants: [{ ref: 'p2', person: teen }] },
      { divisionId: DIV, participants: [{ ref: 'p2', guardian: { ref: 'self', relationship: 'MAE' } }] },
    ]);
    const r = resolveGuardians(twice, resolvePeople(twice, TODAY).people);
    expect(r.errors).toEqual([]);
    expect(r.guardians.get('p2')).toEqual({ ref: 'self', relationship: 'MAE' });
  });
});

describe('aceites', () => {
  const docs: RequiredDocument[] = [
    { versionId: 'v-reg', kind: 'REGULATION', title: 'Regulamento' },
    { versionId: 'v-min', kind: 'MINOR_AUTHORIZATION', title: 'Autorização de menor' },
  ];
  const req = request([
    { divisionId: DIV, participants: [{ ref: 'self' }] },
    {
      divisionId: DIV,
      participants: [{ ref: 'c', person: child, guardian: { ref: 'self', relationship: 'MAE' } }],
    },
    {
      divisionId: DIV,
      participants: [{ ref: 't', person: teen, guardian: { ref: 'self', relationship: 'MAE' } }],
    },
  ]);
  const { people } = resolvePeople(req, TODAY);
  const { guardians } = resolveGuardians(req, people);
  const all = ['self', 'c', 't'];

  it('criança precisa da autorização do responsável; adolescente não; adulto aceita por si', () => {
    const consents = [
      { documentVersionId: 'v-reg', participantRef: 'self', grantedByRef: 'self' },
      { documentVersionId: 'v-reg', participantRef: 'c', grantedByRef: 'self' },
      { documentVersionId: 'v-min', participantRef: 'c', grantedByRef: 'self' },
      { documentVersionId: 'v-reg', participantRef: 't', grantedByRef: 'self' },
    ];
    const ok = checkConsents(consents, all, people, guardians, docs);
    expect(ok.errors).toEqual([]);
    expect(ok.records).toHaveLength(4);

    const missing = checkConsents(
      consents.filter((c) => c.documentVersionId !== 'v-min'),
      all,
      people,
      guardians,
      docs,
    );
    expect(codes(missing.errors)).toEqual(['CONSENT_REQUIRED']);
    const byChild = checkConsents(
      consents.map((c) => (c.participantRef === 'c' ? { ...c, grantedByRef: 'c' } : c)),
      all,
      people,
      guardians,
      docs,
    );
    expect(codes(byChild.errors)).toEqual(['CONSENT_GRANTOR', 'CONSENT_GRANTOR']);
  });

  it('evento sem autorização de menor não aceita criança; versão antiga é recusada', () => {
    const r = checkConsents(
      [{ documentVersionId: 'v-reg', participantRef: 'c', grantedByRef: 'self' }],
      ['c'],
      people,
      guardians,
      docs.filter((d) => d.kind !== 'MINOR_AUTHORIZATION'),
    );
    expect(codes(r.errors)).toEqual(['MINOR_AUTHORIZATION_MISSING']);
    const old = checkConsents(
      [{ documentVersionId: 'v-antiga', participantRef: 'self', grantedByRef: 'self' }],
      ['self'],
      people,
      guardians,
      docs,
    );
    expect(codes(old.errors)).toEqual(['DOCUMENT_OUTDATED', 'CONSENT_REQUIRED']);
  });
});

describe('respostas do formulário', () => {
  const field = (over: Partial<FormFieldDef>): FormFieldDef => ({
    id: 'f',
    key: 'k',
    label: 'Campo',
    type: 'TEXT',
    options: null,
    required: false,
    dataClass: 'COMMON',
    usableInRules: false,
    ...over,
  });
  const fields = [
    field({ key: 'shirt', type: 'SELECT', options: ['P', 'M'], required: true, label: 'Camiseta' }),
    field({ key: 'weight', type: 'DECIMAL' }),
    field({ key: 'laps', type: 'NUMBER' }),
    field({ key: 'tags', type: 'MULTI_SELECT', options: ['a', 'b'] }),
    field({ key: 'born', type: 'DATE' }),
    field({ key: 'ok', type: 'BOOLEAN' }),
    field({ key: 'cert', type: 'FILE' }),
  ];

  it('valida tipo, opções e obrigatoriedade; recusa campo desconhecido e arquivo', () => {
    const good = validateAnswers(
      { shirt: 'M', weight: 72.5, laps: 3, tags: ['a'], born: '2000-01-01', ok: true },
      fields,
      'a',
    );
    expect(good.errors).toEqual([]);
    expect(good.values.get('weight')).toBe(72.5);
    const bad = validateAnswers(
      { weight: 'x', laps: 1.5, tags: ['a', 'a'], born: '01/01/2000', ok: 'sim', cert: 'k', extra: 1 },
      fields,
      'a',
    );
    expect(codes(bad.errors).sort()).toEqual([
      'FIELD_UNKNOWN',
      'FILE_NOT_SUPPORTED',
      'INVALID',
      'INVALID',
      'INVALID',
      'INVALID',
      'INVALID',
      'REQUIRED',
    ]);
  });
});

describe('formatos públicos', () => {
  it('nome abreviado, documento mascarado e código da inscrição', () => {
    expect(shortName('Maria da Silva Souza')).toBe('Maria S.');
    expect(shortName('Cher')).toBe('Cher');
    expect(maskDocument('CPF', '52998224725')).toBe('***.982.247-**');
    expect(maskDocument('PASSPORT', 'AB123456')).toBe('*****456');
    expect(registrationCode('CDC27', 4821)).toBe('CDC27-004821');
  });
});

describe('CSV', () => {
  it('neutraliza fórmulas e escapa separadores', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+55 11')).toBe("'+55 11");
    expect(csvCell('a;b')).toBe('"a;b"');
    expect(csvCell('Maria')).toBe('Maria');
  });
});
