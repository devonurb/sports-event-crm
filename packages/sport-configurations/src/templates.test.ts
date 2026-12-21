import { evaluate, evaluateTeam, verifyDivision, type FieldInfo, type TeamRule } from '@crm/sport-engine';
import { describe, expect, it } from 'vitest';
import { SPORTS, SPORT_TEMPLATES, expandTemplate, findTemplate } from './index.js';

describe('modelos', () => {
  it.each(SPORT_TEMPLATES.map((t) => [t.key, t] as const))(
    '%s: estrutura válida, sem bloqueio nem buraco',
    (_, t) => {
      expect(SPORTS.some((s) => s.slug === t.sport)).toBe(true);
      const { formFields, divisions } = expandTemplate(t);
      const fields: FieldInfo[] = formFields.map((f) => ({ ...f, options: f.options ?? null }));
      for (const d of divisions) {
        const report = verifyDivision({
          name: d.name,
          entryType: d.entryType,
          eligibility: d.eligibility,
          memberRule: d.team?.memberRule ?? null,
          teamRule: d.team?.teamRule ?? null,
          categories: d.categories.map((c, i) => ({ ref: String(i), ...c })),
          fields,
        });
        // Nenhum aviso: modelos não podem nascer com buraco, sobreposição ou categoria inalcançável.
        expect(report.issues, `${t.key} / ${d.name}`).toEqual([]);
      }
    },
  );

  it('corrida: 5 km e 10 km com geral por sexo e faixas de 5 em 5 anos', () => {
    const { divisions } = expandTemplate(findTemplate('corrida-5k-10k')!);
    expect(divisions.map((d) => d.name)).toEqual(['5 km', '10 km']);
    const ten = divisions[1]!;
    const names = ten.categories.map((c) => c.name);
    expect(names.slice(0, 4)).toEqual(['Geral Masculino', 'Geral Feminino', 'M 16-19', 'F 16-19']);
    expect(names).toContain('F 35-39');
    expect(names).toContain('M 80+');
    expect(ten.categories.filter((c) => c.group === 'faixa')).toHaveLength(2 + 2 * 13);
  });

  it('jiu-jitsu: faixa e idade na divisão, peso como categoria de inscrição', () => {
    const t = findTemplate('jiu-jitsu-adulto')!;
    const { divisions, formFields } = expandTemplate(t);
    expect(formFields.filter((f) => f.usableInRules).map((f) => f.key)).toEqual(['belt', 'weightKg']);
    const blue = divisions.find((d) => d.name === 'Adulto Masculino Faixa Azul')!;
    expect(blue.ageReference).toBe('YEAR_END');
    expect(blue.categories.every((c) => c.kind === 'ENTRY')).toBe(true);
    expect(blue.categories.map((c) => c.name)).toContain('Pesadíssimo');
    expect(divisions.find((d) => d.name === 'Absoluto Adulto Masculino Faixa Azul')!.categories).toEqual([]);
  });
});

describe('modelos de equipe', () => {
  it('futsal: 8 a 14 atletas até 17 anos no ano, com comissão técnica', () => {
    const [d] = expandTemplate(findTemplate('futsal-sub17')!).divisions;
    expect(d).toMatchObject({ entryType: 'TEAM', ageReference: 'YEAR_END' });
    expect(d!.team).toMatchObject({
      minMembers: 8,
      maxMembers: 14,
      staffRoles: ['TECNICO', 'PREPARADOR', 'MASSAGISTA'],
    });
    const ok = (age: number, sportSex: string) => evaluate(d!.team!.memberRule!, { age, sportSex }).ok;
    expect(ok(17, 'M')).toBe(true);
    expect(ok(18, 'M')).toBe(false);
    expect(ok(16, 'F')).toBe(false);
  });

  it('triathlon: revezamento de 3 com misto, masculino e feminino excludentes', () => {
    const { divisions } = expandTemplate(findTemplate('triathlon-distancias')!);
    expect(divisions.map((d) => d.name)).toEqual(['Sprint', 'Olímpico', 'Meio Ironman', 'Revezamento']);
    const relay = divisions.at(-1)!;
    const team = (...sexes: string[]) => sexes.map((sportSex) => ({ sportSex, age: 30 }));
    const fits = (members: ReturnType<typeof team>) =>
      relay.categories.filter((c) => evaluateTeam(c.eligibility as TeamRule, members).ok).map((c) => c.name);
    expect(fits(team('M', 'F', 'M'))).toEqual(['Misto']);
    expect(fits(team('M', 'M', 'M'))).toEqual(['Masculino']);
    expect(fits(team('F', 'F', 'F'))).toEqual(['Feminino']);
  });
});
