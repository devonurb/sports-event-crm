import type { Rule } from '@crm/sport-engine';
import type { SportTemplateInput } from './schema.js';

/**
 * Modelos de partida. Tabelas de peso, idade e graduação aqui são exemplos editáveis, não regras de federação
 * (SPORTS-ENGINE §1): o organizador ajusta ao regulamento do evento.
 */

const sex = (value: 'M' | 'F'): Rule => ({ fact: 'sportSex', op: 'eq', value });
const ageBetween = (a: number, b: number): Rule => ({ fact: 'age', op: 'between', value: [a, b] });

const runningDivision = (name: string, minAge: number) => ({
  name,
  entryType: 'INDIVIDUAL' as const,
  ageReference: 'EVENT_DATE' as const,
  eligibility: { fact: 'age', op: 'gte', value: minAge } as Rule,
  categories: [
    { kind: 'CLASSIFICATION' as const, group: 'geral', name: 'Geral Masculino', eligibility: sex('M') },
    { kind: 'CLASSIFICATION' as const, group: 'geral', name: 'Geral Feminino', eligibility: sex('F') },
    {
      kind: 'CLASSIFICATION' as const,
      group: 'faixa',
      name: `M ${minAge}-19`,
      eligibility: { all: [sex('M'), ageBetween(minAge, 19)] } as Rule,
    },
    {
      kind: 'CLASSIFICATION' as const,
      group: 'faixa',
      name: `F ${minAge}-19`,
      eligibility: { all: [sex('F'), ageBetween(minAge, 19)] } as Rule,
    },
  ],
  generators: [
    {
      type: 'ageBands' as const,
      group: 'faixa',
      from: 20,
      to: 79,
      step: 5,
      sexes: ['M', 'F'],
      openEndedFrom: 80,
    },
  ],
});

export const ROAD_RUNNING_5K_10K: SportTemplateInput = {
  sport: 'road-running',
  key: 'corrida-5k-10k',
  version: 1,
  name: 'Corrida de rua 5 km e 10 km',
  description:
    'Duas distâncias com classificação geral por sexo e faixas etárias de 5 em 5 anos (idade na data da prova).',
  formFields: [
    {
      key: 'shirtSize',
      type: 'SELECT',
      label: 'Tamanho da camiseta',
      required: true,
      purpose: 'Separar o kit do atleta',
      options: ['PP', 'P', 'M', 'G', 'GG', 'XG'],
    },
    { key: 'team', type: 'TEXT', label: 'Equipe ou assessoria', purpose: 'Exibir nos resultados' },
  ],
  divisions: [runningDivision('5 km', 14), runningDivision('10 km', 16)],
};

const BELTS = ['branca', 'azul', 'roxa', 'marrom', 'preta'];

/** Pesos de exemplo com kimono, masculino e feminino adulto. Limite superior inclusivo; acima do último, "Pesadíssimo". */
const WEIGHTS: Record<'M' | 'F', [string, number][]> = {
  M: [
    ['Galo', 57.5],
    ['Pluma', 64],
    ['Pena', 70],
    ['Leve', 76],
    ['Médio', 82.3],
    ['Meio-pesado', 88.3],
    ['Pesado', 94.3],
    ['Super-pesado', 100.5],
  ],
  F: [
    ['Galo', 48.5],
    ['Pluma', 53.5],
    ['Pena', 58.5],
    ['Leve', 64],
    ['Médio', 69],
    ['Meio-pesado', 74],
    ['Pesado', 79.3],
  ],
};

function weightCategories(s: 'M' | 'F') {
  const table = WEIGHTS[s];
  const cats = table.map(([name, max], i) => {
    const upper: Rule = { fact: 'field.weightKg', op: 'lte', value: max };
    const prev = i > 0 ? table[i - 1]![1] : null;
    return {
      kind: 'ENTRY' as const,
      name,
      eligibility:
        prev === null ? upper : ({ all: [{ fact: 'field.weightKg', op: 'gt', value: prev }, upper] } as Rule),
    };
  });
  cats.push({
    kind: 'ENTRY' as const,
    name: s === 'M' ? 'Pesadíssimo' : 'Super-pesado',
    eligibility: { fact: 'field.weightKg', op: 'gt', value: table.at(-1)![1] },
  });
  return cats;
}

const label = (s: 'M' | 'F') => (s === 'M' ? 'Masculino' : 'Feminino');

const jiuJitsuDivisions = (['M', 'F'] as const).flatMap((s) =>
  BELTS.flatMap((belt) => {
    const base: Rule[] = [sex(s), ageBetween(18, 29), { fact: 'field.belt', op: 'eq', value: belt }];
    const beltName = belt[0]!.toUpperCase() + belt.slice(1);
    return [
      {
        name: `Adulto ${label(s)} Faixa ${beltName}`,
        ageReference: 'YEAR_END' as const,
        eligibility: { all: base } as Rule,
        categories: weightCategories(s),
      },
      {
        name: `Absoluto Adulto ${label(s)} Faixa ${beltName}`,
        ageReference: 'YEAR_END' as const,
        eligibility: { all: base } as Rule,
      },
    ];
  }),
);

export const JIU_JITSU_ADULT: SportTemplateInput = {
  sport: 'jiu-jitsu',
  key: 'jiu-jitsu-adulto',
  version: 1,
  name: 'Jiu-jitsu adulto por faixa e peso',
  description:
    'Divisões por sexo e faixa (18 a 29 anos completos no ano), com categorias de peso escolhidas na inscrição e absoluto separado.',
  formFields: [
    {
      key: 'belt',
      type: 'SELECT',
      label: 'Faixa',
      required: true,
      usableInRules: true,
      purpose: 'Definir a divisão em que o atleta pode lutar',
      options: BELTS,
    },
    {
      key: 'weightKg',
      type: 'DECIMAL',
      label: 'Peso (kg, com kimono)',
      required: true,
      usableInRules: true,
      purpose: 'Definir a categoria de peso; a pesagem oficial é no dia',
    },
    {
      key: 'academy',
      type: 'TEXT',
      label: 'Academia',
      required: true,
      purpose: 'Exibir na chave e nos resultados',
    },
  ],
  divisions: jiuJitsuDivisions,
};

export const FUTSAL_SUB17: SportTemplateInput = {
  sport: 'futsal',
  key: 'futsal-sub17',
  version: 1,
  name: 'Futsal Sub-17 Masculino',
  description:
    'Inscrição por equipe: 8 a 14 atletas até 17 anos completos no ano, com comissão técnica (técnico, preparador e massagista).',
  formFields: [
    {
      key: 'position',
      type: 'SELECT',
      label: 'Posição',
      purpose: 'Montar a súmula da equipe',
      options: ['Goleiro', 'Fixo', 'Ala', 'Pivô'],
    },
  ],
  divisions: [
    {
      name: 'Sub-17 Masculino',
      entryType: 'TEAM',
      ageReference: 'YEAR_END',
      team: {
        minMembers: 8,
        maxMembers: 14,
        memberRule: { all: [sex('M'), { fact: 'age', op: 'lte', value: 17 }] },
        staffRoles: ['TECNICO', 'PREPARADOR', 'MASSAGISTA'],
      },
    },
  ],
};

const triathlonDivision = (name: string, minAge: number) => ({
  name,
  entryType: 'INDIVIDUAL' as const,
  ageReference: 'YEAR_END' as const,
  eligibility: { fact: 'age', op: 'gte', value: minAge } as Rule,
  categories: [
    { kind: 'CLASSIFICATION' as const, group: 'geral', name: 'Geral Masculino', eligibility: sex('M') },
    { kind: 'CLASSIFICATION' as const, group: 'geral', name: 'Geral Feminino', eligibility: sex('F') },
  ],
  generators: [
    {
      type: 'ageBands' as const,
      group: 'faixa',
      from: minAge,
      to: 69,
      step: 5,
      sexes: ['M', 'F'],
      openEndedFrom: 70,
    },
  ],
});

const count = (s: 'M' | 'F', op: 'gte' | 'eq', value: number) => ({ count: sex(s), op, value });

export const TRIATHLON: SportTemplateInput = {
  sport: 'triathlon',
  key: 'triathlon-distancias',
  version: 1,
  name: 'Triathlon: Sprint, Olímpico, Meio Ironman e Revezamento',
  description:
    'Três distâncias individuais com faixas etárias de 5 em 5 anos (idade no fim do ano) e revezamento de 3 atletas: misto, masculino e feminino.',
  formFields: [
    {
      key: 'federationId',
      type: 'TEXT',
      label: 'Número de federado (se houver)',
      purpose: 'Conferir a filiação à federação',
    },
  ],
  divisions: [
    triathlonDivision('Sprint', 15),
    triathlonDivision('Olímpico', 18),
    triathlonDivision('Meio Ironman', 18),
    {
      name: 'Revezamento',
      entryType: 'TEAM',
      ageReference: 'YEAR_END',
      team: {
        minMembers: 3,
        maxMembers: 3,
        memberRule: { fact: 'age', op: 'gte', value: 16 },
        staffRoles: [],
      },
      categories: [
        { kind: 'ENTRY', name: 'Misto', eligibility: { all: [count('F', 'gte', 1), count('M', 'gte', 1)] } },
        { kind: 'ENTRY', name: 'Masculino', eligibility: count('M', 'eq', 3) },
        { kind: 'ENTRY', name: 'Feminino', eligibility: count('F', 'eq', 3) },
      ],
    },
  ],
};
