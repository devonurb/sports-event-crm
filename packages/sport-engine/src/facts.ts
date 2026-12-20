import { ageOn } from './age.js';
import type { Scalar } from './rules.js';

/** Fatos de um participante, já resolvidos (SPORTS-ENGINE §4). Chave ausente = fato ausente. */
export type Facts = Readonly<Record<string, Scalar | undefined>>;

export interface ParticipantProfile {
  birthDate?: string | null;
  sportSex?: string | null;
  nationality?: string | null;
  isPcd?: boolean | null;
  /** Respostas dos campos personalizados utilizáveis em regras, pela chave do campo. */
  fields?: Readonly<Record<string, Scalar | null | undefined>>;
}

/** Monta os fatos, com a idade na data de referência da divisão (AAAA-MM-DD). */
export function buildFacts(profile: ParticipantProfile, referenceDate: string): Facts {
  const facts: Record<string, Scalar> = {};
  const age = profile.birthDate ? ageOn(profile.birthDate, referenceDate) : null;
  if (age !== null) {
    facts.age = age;
    facts.ageGroupStart = Math.floor(age / 5) * 5;
  }
  if (profile.sportSex) facts.sportSex = profile.sportSex;
  if (profile.nationality) facts.nationality = profile.nationality;
  if (typeof profile.isPcd === 'boolean') facts.isPcd = profile.isPcd;
  for (const [key, value] of Object.entries(profile.fields ?? {})) {
    if (value !== null && value !== undefined && value !== '') facts[`field.${key}`] = value;
  }
  return facts;
}
