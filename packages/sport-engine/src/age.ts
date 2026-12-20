/**
 * Idade por datas civis (SPORTS-ENGINE §4.1), sem horário: quem faz aniversário na data de referência já tem a idade
 * nova. Quem nasceu em 29/02 completa anos em 01/03 nos anos não bissextos.
 */

export type AgeReference = 'EVENT_DATE' | 'YEAR_END' | 'FIXED_DATE';

const CIVIL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface CivilDate {
  year: number;
  month: number;
  day: number;
}

export function parseCivilDate(value: string): CivilDate | null {
  const m = CIVIL_DATE.exec(value);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day)
    return null;
  return { year, month, day };
}

export const formatCivilDate = ({ year, month, day }: CivilDate) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** Data civil de um instante no fuso informado (ex.: largada às 23h30 de Brasília ainda é o mesmo dia). */
export function civilDateIn(instant: Date, timeZone: string): string {
  // en-CA formata como AAAA-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/** Idade completa em `reference` para quem nasceu em `birthDate` (ambos AAAA-MM-DD); `null` se inválido. */
export function ageOn(birthDate: string, reference: string): number | null {
  const birth = parseCivilDate(birthDate);
  const ref = parseCivilDate(reference);
  if (!birth || !ref) return null;
  let age = ref.year - birth.year;
  if (ref.month < birth.month || (ref.month === birth.month && ref.day < birth.day)) age -= 1;
  return age < 0 ? null : age;
}

/** Data de referência da idade da divisão, como AAAA-MM-DD. */
export function ageReferenceDate(input: {
  ageReference: AgeReference;
  eventStartsAt: Date;
  timezone: string;
  fixedDate?: string | null;
}): string {
  const eventDate = civilDateIn(input.eventStartsAt, input.timezone);
  switch (input.ageReference) {
    case 'EVENT_DATE':
      return eventDate;
    case 'YEAR_END':
      return `${eventDate.slice(0, 4)}-12-31`;
    case 'FIXED_DATE':
      if (!input.fixedDate || !parseCivilDate(input.fixedDate)) {
        throw new Error('FIXED_DATE exige uma data de referência válida');
      }
      return input.fixedDate;
  }
}

/** dd/mm/aaaa, para mensagens. */
export function brDate(civil: string): string {
  const d = parseCivilDate(civil);
  return d ? `${String(d.day).padStart(2, '0')}/${String(d.month).padStart(2, '0')}/${d.year}` : civil;
}
