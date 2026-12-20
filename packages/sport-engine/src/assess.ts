import { ageReferenceDate, type AgeReference } from './age.js';
import { evaluate, type EvaluationContext, type Reason } from './evaluate.js';
import { buildFacts, type Facts, type ParticipantProfile } from './facts.js';
import { isTeamOnly, type Rule, type TeamRule } from './rules.js';

export interface AssessDivision {
  id: string;
  name: string;
  entryType: 'INDIVIDUAL' | 'TEAM';
  ageReference: AgeReference;
  ageReferenceDate?: string | null;
  eligibility?: Rule | null;
  memberRule?: Rule | null;
  categories: readonly {
    id: string;
    name: string;
    kind: 'ENTRY' | 'CLASSIFICATION';
    group?: string | null;
    eligibility?: Rule | TeamRule | null;
  }[];
}

export interface CategoryAssessment {
  id: string;
  name: string;
  kind: 'ENTRY' | 'CLASSIFICATION';
  group: string | null;
  /** `null` quando depende da composição da equipe e não se decide por uma pessoa. */
  eligible: boolean | null;
  reasons: Reason[];
}

export interface DivisionAssessment {
  id: string;
  name: string;
  eligible: boolean;
  reasons: Reason[];
  referenceDate: string;
  facts: Facts;
  categories: CategoryAssessment[];
}

/**
 * Onde um perfil se encaixa (PRD RF22, SPORTS-ENGINE §6.1): para cada divisão, se é elegível e por quê, e o mesmo
 * para cada categoria. Em divisão de equipe, avalia a regra de cada membro.
 */
export function assessProfile(
  profile: ParticipantProfile,
  divisions: readonly AssessDivision[],
  event: { startsAt: Date; timezone: string },
  ctx: Omit<EvaluationContext, 'ageReferenceDate'> = {},
): DivisionAssessment[] {
  return divisions.map((d) => {
    const referenceDate = ageReferenceDate({
      ageReference: d.ageReference,
      eventStartsAt: event.startsAt,
      timezone: event.timezone,
      fixedDate: d.ageReferenceDate,
    });
    const facts = buildFacts(profile, referenceDate);
    const local = { ...ctx, ageReferenceDate: referenceDate };
    const rule = d.entryType === 'TEAM' ? d.memberRule : d.eligibility;
    const division = rule ? evaluate(rule, facts, local) : { ok: true, reasons: [] };
    return {
      id: d.id,
      name: d.name,
      eligible: division.ok,
      reasons: division.reasons,
      referenceDate,
      facts,
      categories: d.categories.map((c) => {
        if (c.eligibility && isTeamOnly(c.eligibility)) {
          return {
            id: c.id,
            name: c.name,
            kind: c.kind,
            group: c.group ?? null,
            eligible: null,
            reasons: [],
          };
        }
        const r = c.eligibility ? evaluate(c.eligibility as Rule, facts, local) : { ok: true, reasons: [] };
        return {
          id: c.id,
          name: c.name,
          kind: c.kind,
          group: c.group ?? null,
          eligible: r.ok,
          reasons: r.reasons,
        };
      }),
    };
  });
}
