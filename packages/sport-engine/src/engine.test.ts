import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ageOn,
  ageReferenceDate,
  assessProfile,
  buildFacts,
  evaluate,
  evaluateTeam,
  expandAgeBands,
  ruleSchema,
  teamRuleSchema,
  verifyDivision,
  type CategoryInput,
  type DivisionInput,
  type FieldInfo,
  type Rule,
} from './index.js';

const ok = (rule: Rule, facts: Record<string, string | number | boolean>) => evaluate(rule, facts).ok;

describe('operadores (tabela de casos com limites)', () => {
  const cases: [Rule, Record<string, string | number | boolean>, boolean][] = [
    [{ fact: 'sportSex', op: 'eq', value: 'M' }, { sportSex: 'M' }, true],
    [{ fact: 'sportSex', op: 'eq', value: 'M' }, { sportSex: 'F' }, false],
    [{ fact: 'sportSex', op: 'neq', value: 'M' }, { sportSex: 'F' }, true],
    [{ fact: 'field.belt', op: 'in', value: ['azul', 'roxa'] }, { 'field.belt': 'roxa' }, true],
    [{ fact: 'field.belt', op: 'in', value: ['azul', 'roxa'] }, { 'field.belt': 'preta' }, false],
    [{ fact: 'field.belt', op: 'nin', value: ['preta'] }, { 'field.belt': 'azul' }, true],
    [{ fact: 'age', op: 'gte', value: 16 }, { age: 16 }, true],
    [{ fact: 'age', op: 'gte', value: 16 }, { age: 15 }, false],
    [{ fact: 'age', op: 'gt', value: 16 }, { age: 16 }, false],
    [{ fact: 'age', op: 'lt', value: 16 }, { age: 15 }, true],
    [{ fact: 'age', op: 'between', value: [30, 34] }, { age: 30 }, true],
    [{ fact: 'age', op: 'between', value: [30, 34] }, { age: 34 }, true],
    [{ fact: 'age', op: 'between', value: [30, 34] }, { age: 35 }, false],
    [{ fact: 'age', op: 'between', value: [30, 34] }, { age: 29 }, false],
    // Pesos decimais: "lte 76" pega 76,0 e não 76,01; "gt 76" é o contrário.
    [{ fact: 'field.weightKg', op: 'lte', value: 76 }, { 'field.weightKg': 76 }, true],
    [{ fact: 'field.weightKg', op: 'lte', value: 76 }, { 'field.weightKg': 76.01 }, false],
    [{ fact: 'field.weightKg', op: 'gt', value: 76 }, { 'field.weightKg': 76 }, false],
    [{ fact: 'field.weightKg', op: 'gt', value: 76 }, { 'field.weightKg': 76.01 }, true],
    [{ fact: 'field.weightKg', op: 'lte', value: 70.5 }, { 'field.weightKg': 70.5 }, true],
    [{ fact: 'field.federationId', op: 'exists' }, { 'field.federationId': 'X1' }, true],
    [{ fact: 'isPcd', op: 'eq', value: true }, { isPcd: true }, true],
    // Texto numa comparação numérica nunca satisfaz.
    [{ fact: 'age', op: 'gte', value: 1 }, { age: '30' }, false],
    [
      {
        all: [
          { fact: 'age', op: 'gte', value: 18 },
          { fact: 'sportSex', op: 'eq', value: 'F' },
        ],
      },
      { age: 20, sportSex: 'F' },
      true,
    ],
    [
      {
        any: [
          { fact: 'age', op: 'lt', value: 18 },
          { fact: 'sportSex', op: 'eq', value: 'F' },
        ],
      },
      { age: 20, sportSex: 'F' },
      true,
    ],
    [{ not: { fact: 'sportSex', op: 'eq', value: 'F' } }, { sportSex: 'M' }, true],
    [{ not: { fact: 'sportSex', op: 'eq', value: 'F' } }, { sportSex: 'F' }, false],
  ];
  it.each(cases)('%j com %j → %s', (rule, facts, expected) => {
    expect(ruleSchema.safeParse(rule).success).toBe(true);
    expect(ok(rule, facts)).toBe(expected);
  });
});

describe('fato ausente', () => {
  it('nunca resulta em elegível, nem em neq, nin, not ou any', () => {
    const rules: Rule[] = [
      { fact: 'age', op: 'gte', value: 0 },
      { fact: 'sportSex', op: 'neq', value: 'M' },
      { fact: 'field.belt', op: 'nin', value: ['preta'] },
      { fact: 'field.belt', op: 'exists' },
      { not: { fact: 'sportSex', op: 'eq', value: 'M' } },
      {
        any: [
          { fact: 'age', op: 'gte', value: 0 },
          { fact: 'sportSex', op: 'neq', value: 'X' },
        ],
      },
    ];
    for (const rule of rules) {
      const result = evaluate(rule, {});
      expect(result.ok, JSON.stringify(rule)).toBe(false);
      expect(result.reasons.every((r) => r.code === 'MISSING_FACT')).toBe(true);
    }
  });

  it('em propriedade: qualquer regra avaliada sem fatos é inelegível', () => {
    const leaf = fc.oneof(
      fc.record({
        fact: fc.constantFrom('age', 'field.x'),
        op: fc.constantFrom('gte', 'lte', 'gt', 'lt'),
        value: fc.integer(),
      }),
      fc.record({
        fact: fc.constantFrom('sportSex', 'field.y'),
        op: fc.constantFrom('eq', 'neq'),
        value: fc.string(),
      }),
      fc.record({ fact: fc.constant('field.z'), op: fc.constant('exists') }),
    ) as fc.Arbitrary<Rule>;
    const rule: fc.Arbitrary<Rule> = fc.letrec<{ r: Rule }>((tie) => ({
      r: fc.oneof(
        { depthSize: 'small', withCrossShrink: true },
        leaf,
        fc.record({ all: fc.array(tie('r'), { minLength: 1, maxLength: 3 }) }),
        fc.record({ any: fc.array(tie('r'), { minLength: 1, maxLength: 3 }) }),
        fc.record({ not: tie('r') }),
      ),
    })).r;
    fc.assert(fc.property(rule, (r) => !evaluate(r, {}).ok));
  });
});

describe('motivos', () => {
  it('dizem o limite e o valor, com a data de referência da idade', () => {
    const result = evaluate(
      { fact: 'age', op: 'between', value: [30, 34] },
      { age: 35 },
      { ageReferenceDate: '2027-12-31' },
    );
    expect(result.reasons).toEqual([
      {
        code: 'NOT_SATISFIED',
        fact: 'age',
        message: 'Idade em 31/12/2027 deve estar entre 30 e 34 (sua idade: 35)',
      },
    ]);
    const belt = evaluate(
      { fact: 'field.belt', op: 'eq', value: 'azul' },
      { 'field.belt': 'roxa' },
      { labels: { 'field.belt': 'Faixa' } },
    );
    expect(belt.reasons[0]!.message).toBe('Faixa deve ser azul (informado: roxa)');
    expect(evaluate({ fact: 'sportSex', op: 'eq', value: 'F' }, { sportSex: 'M' }).reasons[0]!.message).toBe(
      'Sexo esportivo deve ser Feminino (informado: Masculino)',
    );
  });

  it('`all` junta todos os motivos; `any` só quando nenhuma alternativa passa', () => {
    const rule: Rule = {
      all: [
        { fact: 'age', op: 'gte', value: 18 },
        { fact: 'sportSex', op: 'eq', value: 'F' },
      ],
    };
    expect(evaluate(rule, { age: 10, sportSex: 'M' }).reasons).toHaveLength(2);
    expect(evaluate({ any: rule.all }, { age: 20, sportSex: 'M' }).reasons).toHaveLength(0);
  });
});

describe('idade', () => {
  it('aniversário no dia do evento já conta; véspera não', () => {
    expect(ageOn('1990-05-10', '2027-05-10')).toBe(37);
    expect(ageOn('1990-05-11', '2027-05-10')).toBe(36);
  });

  it('nascido em 29/02 completa anos em 01/03 nos anos não bissextos', () => {
    expect(ageOn('2008-02-29', '2027-02-28')).toBe(18);
    expect(ageOn('2008-02-29', '2027-03-01')).toBe(19);
    expect(ageOn('2008-02-29', '2028-02-29')).toBe(20);
  });

  it('data inválida ou futura não vira idade', () => {
    expect(ageOn('2027-02-30', '2027-05-01')).toBeNull();
    expect(ageOn('2030-01-01', '2027-05-01')).toBeNull();
    expect(buildFacts({ birthDate: '2030-01-01', sportSex: 'M' }, '2027-05-01')).toEqual({ sportSex: 'M' });
  });

  it('YEAR_END × EVENT_DATE', () => {
    const startsAt = new Date('2027-05-10T10:00:00Z');
    const tz = 'America/Sao_Paulo';
    expect(ageReferenceDate({ ageReference: 'EVENT_DATE', eventStartsAt: startsAt, timezone: tz })).toBe(
      '2027-05-10',
    );
    expect(ageReferenceDate({ ageReference: 'YEAR_END', eventStartsAt: startsAt, timezone: tz })).toBe(
      '2027-12-31',
    );
    expect(
      ageReferenceDate({
        ageReference: 'FIXED_DATE',
        eventStartsAt: startsAt,
        timezone: tz,
        fixedDate: '2027-01-01',
      }),
    ).toBe('2027-01-01');
    const born = '2000-09-01';
    expect(ageOn(born, '2027-05-10')).toBe(26);
    expect(ageOn(born, '2027-12-31')).toBe(27);
  });

  it('usa o dia no fuso do evento', () => {
    // 31/12 às 23h em São Paulo já é 01/01 em UTC.
    const startsAt = new Date('2028-01-01T02:00:00Z');
    expect(
      ageReferenceDate({
        ageReference: 'EVENT_DATE',
        eventStartsAt: startsAt,
        timezone: 'America/Sao_Paulo',
      }),
    ).toBe('2027-12-31');
    expect(
      ageReferenceDate({ ageReference: 'YEAR_END', eventStartsAt: startsAt, timezone: 'America/Sao_Paulo' }),
    ).toBe('2027-12-31');
    expect(ageReferenceDate({ ageReference: 'EVENT_DATE', eventStartsAt: startsAt, timezone: 'UTC' })).toBe(
      '2028-01-01',
    );
  });
});

describe('gramática', () => {
  it('recusa operador desconhecido, texto como regra e campo malformado', () => {
    for (const bad of [
      { fact: 'age', op: 'matches', value: '.*' },
      'age >= 18',
      { fact: 'field.Bad-Key', op: 'eq', value: 1 },
      { fact: 'birthDate', op: 'eq', value: '2000-01-01' },
      { fact: 'age', op: 'between', value: [34, 30] },
      { fact: 'age', op: 'gte', value: 18, extra: true },
      { all: [] },
    ]) {
      expect(ruleSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('limita profundidade, nós e tamanho de lista', () => {
    let deep: Rule = { fact: 'age', op: 'gte', value: 1 };
    for (let i = 0; i < 6; i++) deep = { not: deep };
    expect(ruleSchema.safeParse(deep).success).toBe(false);
    const wide: Rule = {
      all: Array.from({ length: 50 }, () => ({ fact: 'age', op: 'gte', value: 1 }) as Rule),
    };
    expect(ruleSchema.safeParse(wide).success).toBe(false);
    const list = { fact: 'field.city', op: 'in', value: Array.from({ length: 201 }, (_, i) => `c${i}`) };
    expect(ruleSchema.safeParse(list).success).toBe(false);
  });

  it('regras de equipe só no esquema de equipe', () => {
    const team = { count: { fact: 'sportSex', op: 'eq', value: 'F' }, op: 'gte', value: 1 };
    expect(teamRuleSchema.safeParse(team).success).toBe(true);
    expect(ruleSchema.safeParse(team).success).toBe(false);
    expect(teamRuleSchema.safeParse({ all: [team, { sum: 'age', op: 'gte', value: 160 }] }).success).toBe(
      true,
    );
  });
});

describe('regras de equipe', () => {
  const mixed = {
    all: [
      { count: { fact: 'sportSex', op: 'eq', value: 'F' }, op: 'gte', value: 1 },
      { count: { fact: 'sportSex', op: 'eq', value: 'M' }, op: 'gte', value: 1 },
    ],
  } as const;

  it('count, sum e distinct', () => {
    const members = [
      { sportSex: 'F', age: 40, 'field.club': 'A' },
      { sportSex: 'M', age: 50, 'field.club': 'A' },
      { sportSex: 'M', age: 70, 'field.club': 'A' },
    ];
    expect(evaluateTeam(teamRuleSchema.parse(mixed), members).ok).toBe(true);
    expect(evaluateTeam({ sum: 'age', op: 'gte', value: 160 }, members).ok).toBe(true);
    expect(evaluateTeam({ sum: 'age', op: 'gte', value: 161 }, members).ok).toBe(false);
    expect(evaluateTeam({ distinct: 'field.club', op: 'eq', value: 1 }, members).ok).toBe(true);
    expect(evaluateTeam({ fact: 'memberCount', op: 'eq', value: 3 }, members).ok).toBe(true);
  });

  it('com membros incompletos não passa por omissão', () => {
    const incomplete = [{ sportSex: 'F', age: 40 }, { age: 50 }];
    expect(evaluateTeam(teamRuleSchema.parse(mixed), incomplete).ok).toBe(false);
    const sum = evaluateTeam({ sum: 'age', op: 'lte', value: 1000 }, [{ age: 40 }, {}]);
    expect(sum.ok).toBe(false);
    expect(sum.reasons[0]!.code).toBe('MISSING_FACT');
    expect(
      evaluateTeam({ distinct: 'field.club', op: 'lte', value: 5 }, [{ 'field.club': 'A' }, {}]).ok,
    ).toBe(false);
    expect(evaluateTeam(teamRuleSchema.parse(mixed), []).ok).toBe(false);
  });
});

describe('gerador de faixas etárias (propriedade)', () => {
  it('todo perfil elegível à divisão cai em exatamente uma faixa do grupo', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 60 }),
        fc.integer({ min: 1, max: 15 }),
        fc.integer({ min: 0, max: 50 }),
        fc.subarray(['M', 'F', 'X'], { minLength: 1 }),
        fc.integer({ min: 0, max: 130 }),
        fc.constantFrom('M', 'F', 'X'),
        (from, step, span, sexes, age, sex) => {
          const to = from + span;
          const bands = expandAgeBands({
            type: 'ageBands',
            group: 'faixa',
            from,
            to,
            step,
            sexes,
            openEndedFrom: to + 1,
          });
          const division: Rule = {
            all: [
              { fact: 'age', op: 'gte', value: from },
              { fact: 'sportSex', op: 'in', value: sexes },
            ],
          };
          const facts = { age, sportSex: sex };
          const hits = bands.filter((b) => evaluate(b.eligibility, facts).ok).length;
          return evaluate(division, facts).ok ? hits === 1 : hits === 0;
        },
      ),
      { numRuns: 500 },
    );
  });

  it('nomes e última faixa encurtada', () => {
    const names = expandAgeBands({
      type: 'ageBands',
      group: 'g',
      from: 20,
      to: 32,
      step: 5,
      sexes: ['F'],
    }).map((b) => b.name);
    expect(names).toEqual(['F 20-24', 'F 25-29', 'F 30-32']);
    const open = expandAgeBands({
      type: 'ageBands',
      group: 'g',
      from: 20,
      to: 79,
      step: 5,
      sexes: ['M'],
      openEndedFrom: 80,
    });
    expect(open).toHaveLength(13);
    expect(open.at(-1)!.name).toBe('M 80+');
  });
});

const fields: FieldInfo[] = [
  { key: 'weightKg', label: 'Peso', type: 'DECIMAL', dataClass: 'COMMON', usableInRules: true },
  {
    key: 'belt',
    label: 'Faixa',
    type: 'SELECT',
    dataClass: 'COMMON',
    usableInRules: true,
    options: ['azul', 'roxa'],
  },
  {
    key: 'bloodType',
    label: 'Tipo sanguíneo',
    type: 'SELECT',
    dataClass: 'HEALTH',
    usableInRules: true,
    options: ['A'],
  },
  { key: 'academy', label: 'Academia', type: 'TEXT', dataClass: 'COMMON', usableInRules: false },
];
const cat = (ref: string, eligibility: Rule | null, extra: Partial<CategoryInput> = {}): CategoryInput => ({
  ref,
  name: ref,
  kind: 'CLASSIFICATION',
  group: 'faixa',
  eligibility,
  ...extra,
});
const division = (over: Partial<DivisionInput>): DivisionInput => ({
  name: '10 km',
  entryType: 'INDIVIDUAL',
  eligibility: { fact: 'age', op: 'gte', value: 16 },
  categories: [],
  fields,
  ...over,
});
const codes = (d: DivisionInput) => verifyDivision(d).issues.map((i) => `${i.severity}:${i.code}`);

describe('verificações de estrutura', () => {
  it('faixas do gerador com 16-19 manual: sem bloqueio, sem buraco', () => {
    const categories = [
      cat('M 16-19', {
        all: [
          { fact: 'sportSex', op: 'eq', value: 'M' },
          { fact: 'age', op: 'between', value: [16, 19] },
        ],
      }),
      cat('F 16-19', {
        all: [
          { fact: 'sportSex', op: 'eq', value: 'F' },
          { fact: 'age', op: 'between', value: [16, 19] },
        ],
      }),
      ...expandAgeBands({
        type: 'ageBands',
        group: 'faixa',
        from: 20,
        to: 79,
        step: 5,
        sexes: ['M', 'F'],
        openEndedFrom: 80,
      }).map((b) => cat(b.name, b.eligibility)),
    ];
    expect(codes(division({ categories }))).toEqual([]);
  });

  it('sobreposição bloqueia, com exemplo; buraco e inalcançável avisam', () => {
    const report = verifyDivision(
      division({
        categories: [
          cat('A', { fact: 'age', op: 'between', value: [16, 40] }),
          cat('B', { fact: 'age', op: 'between', value: [40, 60] }),
          cat('C', { fact: 'age', op: 'lt', value: 10 }),
        ],
      }),
    );
    expect(report.blocking).toBe(true);
    const overlap = report.issues.find((i) => i.code === 'OVERLAP')!;
    expect(overlap.example).toMatchObject({ age: 40 });
    expect(overlap.message).toContain('Idade 40');
    expect(report.issues.find((i) => i.code === 'GAP')!.example).toMatchObject({ age: 61 });
    expect(report.issues.find((i) => i.code === 'UNREACHABLE')!.categories).toEqual(['C']);
  });

  it('pesos: limites lte/gt contíguos não se sobrepõem nem deixam buraco', () => {
    const categories = [
      cat('Pena', { fact: 'field.weightKg', op: 'lte', value: 70 }),
      cat('Leve', {
        all: [
          { fact: 'field.weightKg', op: 'gt', value: 70 },
          { fact: 'field.weightKg', op: 'lte', value: 76 },
        ],
      }),
      cat('Pesado', { fact: 'field.weightKg', op: 'gt', value: 76 }),
    ];
    expect(codes(division({ eligibility: null, categories }))).toEqual([]);
    const withGap = [
      categories[0]!,
      cat('Leve', { all: [{ fact: 'field.weightKg', op: 'gt', value: 70.5 }] }),
    ];
    expect(codes(division({ eligibility: null, categories: withGap }))).toContain('WARN:GAP');
  });

  it('campo de saúde, inexistente ou não marcado bloqueia', () => {
    expect(codes(division({ eligibility: { fact: 'field.bloodType', op: 'eq', value: 'A' } }))).toEqual([
      'BLOCK:HEALTH_FIELD',
    ]);
    expect(codes(division({ eligibility: { fact: 'field.nope', op: 'exists' } }))).toEqual([
      'BLOCK:FIELD_UNKNOWN',
    ]);
    expect(
      codes(division({ categories: [cat('X', { fact: 'field.academy', op: 'eq', value: 'A' })] })),
    ).toEqual(['BLOCK:FIELD_NOT_USABLE']);
    expect(codes(division({ eligibility: { fact: 'field.belt', op: 'gte', value: 1 } }))).toEqual([
      'BLOCK:FACT_TYPE_MISMATCH',
    ]);
  });

  it('categoria de inscrição inalcançável, capacidade e regra de equipe em divisão individual', () => {
    const entry = cat(
      'Infantil',
      { fact: 'age', op: 'lt', value: 12 },
      { kind: 'ENTRY', group: null, capacity: 80 },
    );
    expect(codes(division({ capacity: 50, categories: [entry] }))).toEqual([
      'WARN:CAPACITY_EXCEEDED',
      'WARN:UNREACHABLE',
    ]);
    const team = cat('Misto', null, { kind: 'ENTRY', group: null });
    team.eligibility = { count: { fact: 'sportSex', op: 'eq', value: 'F' }, op: 'gte', value: 1 };
    expect(codes(division({ categories: [team] }))).toEqual(['BLOCK:TEAM_RULE_NOT_ALLOWED']);
    expect(
      codes(
        division({
          entryType: 'TEAM',
          memberRule: { fact: 'age', op: 'gte', value: 16 },
          categories: [team],
        }),
      ),
    ).toEqual([]);
  });
});

describe('testar perfil', () => {
  it('diz em quais divisões e categorias o perfil cai e por quê', () => {
    const [run, kids] = assessProfile(
      { birthDate: '1992-08-15', sportSex: 'F' },
      [
        {
          id: 'd1',
          name: '10 km',
          entryType: 'INDIVIDUAL',
          ageReference: 'EVENT_DATE',
          eligibility: { fact: 'age', op: 'gte', value: 16 },
          categories: expandAgeBands({
            type: 'ageBands',
            group: 'faixa',
            from: 20,
            to: 39,
            step: 5,
            sexes: ['M', 'F'],
          }).map((b, i) => ({ id: `c${i}`, ...b })),
        },
        {
          id: 'd2',
          name: 'Kids',
          entryType: 'INDIVIDUAL',
          ageReference: 'YEAR_END',
          eligibility: { fact: 'age', op: 'lte', value: 12 },
          categories: [],
        },
      ],
      { startsAt: new Date('2027-05-10T09:00:00-03:00'), timezone: 'America/Sao_Paulo' },
    );
    expect(run!.eligible).toBe(true);
    expect(run!.facts).toMatchObject({ age: 34, sportSex: 'F' });
    expect(run!.categories.filter((c) => c.eligible).map((c) => c.name)).toEqual(['F 30-34']);
    expect(kids!.eligible).toBe(false);
    expect(kids!.reasons[0]!.message).toBe('Idade em 31/12/2027 deve ser no máximo 12 (sua idade: 35)');
  });
});
