import { ageOn } from '@crm/sport-engine';
import { normalizeDocument, type ProblemFieldError } from '@crm/shared-types';
import type { AnswerValue, CreateOrderRequest, Person } from '@crm/validation';

/**
 * Regras puras do pedido público (API §4.1, §4.3; SECURITY-LGPD §5). Sem banco: quem chama carrega a estrutura
 * do evento e decide o código do erro. Cada função devolve a lista de problemas com o caminho no corpo enviado.
 */

export const ADULT_AGE = 18;
/** Abaixo desta idade, a autorização específica do responsável é obrigatória (ECA: criança até 12 incompletos). */
export const CHILD_AGE = 12;

export interface ResolvedPerson {
  ref: string;
  person: Person;
  isBuyer: boolean;
  /** Idade civil hoje (no fuso do evento): define menoridade, não elegibilidade. */
  age: number;
}

export interface Guardian {
  ref: string;
  relationship: string;
}

/** Pessoas do pedido por `ref`: `self` é o comprador; as demais são definidas uma vez, no primeiro `person`. */
export function resolvePeople(
  req: CreateOrderRequest,
  today: string,
): { people: Map<string, ResolvedPerson>; errors: ProblemFieldError[] } {
  const errors: ProblemFieldError[] = [];
  const people = new Map<string, ResolvedPerson>();
  const add = (ref: string, person: Person, isBuyer: boolean) =>
    people.set(ref, { ref, person, isBuyer, age: ageOn(person.birthDate, today) ?? -1 });

  add('self', req.buyer, true);
  (req.people ?? []).forEach((p, i) => {
    if (p.ref === 'self' || people.has(p.ref)) {
      errors.push({ path: `people.${i}.ref`, code: 'REF_CONFLICT', message: 'Referência repetida.' });
      return;
    }
    add(p.ref, p.person, false);
  });
  req.items.forEach((item, i) =>
    item.participants.forEach((p, j) => {
      const path = `items.${i}.participants.${j}`;
      if (!p.person) return;
      if (p.ref === 'self') {
        errors.push({
          path: `${path}.person`,
          code: 'SELF_IS_BUYER',
          message: 'Os dados de "self" são os do comprador.',
        });
        return;
      }
      const known = people.get(p.ref);
      if (known && JSON.stringify(known.person) !== JSON.stringify(p.person)) {
        errors.push({
          path: `${path}.person`,
          code: 'REF_CONFLICT',
          message: 'A mesma referência foi enviada com dados diferentes.',
        });
        return;
      }
      if (!known) add(p.ref, p.person, false);
    }),
  );
  req.items.forEach((item, i) =>
    item.participants.forEach((p, j) => {
      if (!people.has(p.ref)) {
        errors.push({
          path: `items.${i}.participants.${j}.ref`,
          code: 'REF_UNKNOWN',
          message: 'Informe os dados desta pessoa.',
        });
      }
    }),
  );

  // Mesmo documento com duas referências (pessoa repetida com outro nome no pedido).
  const byDocument = new Map<string, string>();
  for (const p of people.values()) {
    const doc = `${p.person.document.type}:${normalizeDocument(p.person.document.number)}`;
    const other = byDocument.get(doc);
    if (other) {
      errors.push({
        path: p.isBuyer ? 'buyer.document' : `people.${p.ref}.document`,
        code: 'DOCUMENT_REPEATED',
        message: `O mesmo documento foi informado para "${other}" e "${p.ref}".`,
      });
    }
    byDocument.set(doc, p.ref);
  }
  if (people.get('self')!.age < ADULT_AGE) {
    errors.push({
      path: 'buyer.birthDate',
      code: 'BUYER_MINOR',
      message: 'O comprador precisa ser maior de idade.',
    });
  }
  return { people, errors };
}

/**
 * Menor de 18 só se inscreve com responsável maior de idade no mesmo pedido (SECURITY-LGPD §5). Devolve o
 * responsável de cada menor (o primeiro declarado vale para o pedido inteiro).
 */
export function resolveGuardians(
  req: CreateOrderRequest,
  people: ReadonlyMap<string, ResolvedPerson>,
): { guardians: Map<string, Guardian>; errors: ProblemFieldError[] } {
  const errors: ProblemFieldError[] = [];
  const guardians = new Map<string, Guardian>();
  const firstPath = new Map<string, string>();
  req.items.forEach((item, i) =>
    item.participants.forEach((p, j) => {
      const path = `items.${i}.participants.${j}`;
      const who = people.get(p.ref);
      if (!who) return;
      if (!firstPath.has(p.ref)) firstPath.set(p.ref, path);
      if (!p.guardian) return;
      if (who.age >= ADULT_AGE) {
        errors.push({
          path: `${path}.guardian`,
          code: 'GUARDIAN_NOT_NEEDED',
          message: 'Maior de idade não tem responsável.',
        });
        return;
      }
      const guardian = people.get(p.guardian.ref);
      if (!guardian || guardian.age < ADULT_AGE || p.guardian.ref === p.ref) {
        errors.push({
          path: `${path}.guardian.ref`,
          code: 'GUARDIAN_INVALID',
          message: 'O responsável precisa ser uma pessoa maior de idade deste pedido.',
        });
        return;
      }
      const known = guardians.get(p.ref);
      if (known && known.ref !== p.guardian.ref) {
        errors.push({
          path: `${path}.guardian.ref`,
          code: 'GUARDIAN_CONFLICT',
          message: 'Informe um único responsável.',
        });
        return;
      }
      guardians.set(p.ref, { ref: p.guardian.ref, relationship: p.guardian.relationship });
    }),
  );
  for (const [ref, path] of firstPath) {
    if (people.get(ref)!.age < ADULT_AGE && !guardians.has(ref)) {
      errors.push({
        path: `${path}.guardian`,
        code: 'GUARDIAN_REQUIRED',
        message: 'Menor de idade precisa de um responsável maior de idade no pedido.',
      });
    }
  }
  return { guardians, errors };
}

export interface FormFieldDef {
  id: string;
  key: string;
  label: string;
  type: 'TEXT' | 'NUMBER' | 'DECIMAL' | 'DATE' | 'SELECT' | 'MULTI_SELECT' | 'BOOLEAN' | 'FILE';
  options: readonly string[] | null;
  required: boolean;
  dataClass: 'COMMON' | 'SENSITIVE' | 'HEALTH';
  usableInRules: boolean;
}

const empty = (v: AnswerValue | undefined) =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** Respostas contra o formulário da divisão. Campos de arquivo chegam por upload, que ainda não existe no S5. */
export function validateAnswers(
  answers: Readonly<Record<string, AnswerValue>> | undefined,
  fields: readonly FormFieldDef[],
  path: string,
): { values: Map<string, AnswerValue>; errors: ProblemFieldError[] } {
  const errors: ProblemFieldError[] = [];
  const values = new Map<string, AnswerValue>();
  const byKey = new Map(fields.map((f) => [f.key, f]));
  for (const key of Object.keys(answers ?? {})) {
    if (!byKey.has(key))
      errors.push({
        path: `${path}.${key}`,
        code: 'FIELD_UNKNOWN',
        message: 'Campo inexistente neste formulário.',
      });
  }
  for (const f of fields) {
    const v = answers?.[f.key];
    const at = `${path}.${f.key}`;
    if (f.type === 'FILE') {
      if (!empty(v))
        errors.push({
          path: at,
          code: 'FILE_NOT_SUPPORTED',
          message: 'Envio de arquivo ainda não disponível.',
        });
      continue;
    }
    if (empty(v)) {
      if (f.required) errors.push({ path: at, code: 'REQUIRED', message: `Preencha "${f.label}".` });
      continue;
    }
    const problem = typeProblem(f, v!);
    if (problem) errors.push({ path: at, code: 'INVALID', message: problem });
    else values.set(f.key, typeof v === 'string' ? v.trim() : v!);
  }
  return { values, errors };
}

function typeProblem(f: FormFieldDef, v: AnswerValue): string | null {
  switch (f.type) {
    case 'TEXT':
      return typeof v === 'string' && v.trim().length <= 500 ? null : 'Texto de até 500 caracteres.';
    case 'NUMBER':
      return typeof v === 'number' && Number.isInteger(v) ? null : 'Informe um número inteiro.';
    case 'DECIMAL':
      return typeof v === 'number' ? null : 'Informe um número.';
    case 'DATE':
      return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
        ? null
        : 'Informe uma data (AAAA-MM-DD).';
    case 'BOOLEAN':
      return typeof v === 'boolean' ? null : 'Responda sim ou não.';
    case 'SELECT':
      return typeof v === 'string' && (f.options ?? []).includes(v) ? null : 'Escolha uma das opções.';
    case 'MULTI_SELECT':
      return Array.isArray(v) && new Set(v).size === v.length && v.every((x) => (f.options ?? []).includes(x))
        ? null
        : 'Escolha entre as opções.';
    default:
      return 'Tipo de campo não suportado.';
  }
}

export interface RequiredDocument {
  versionId: string;
  kind: 'REGULATION' | 'LIABILITY_WAIVER' | 'MINOR_AUTHORIZATION' | 'PRIVACY_POLICY' | 'OTHER';
  title: string;
}

export interface ConsentToRecord {
  participantRef: string;
  grantedByRef: string;
  document: RequiredDocument;
}

/**
 * Aceites (API §4.1 passo 2): cada pessoa inscrita aceita a versão vigente de cada documento do evento; a
 * autorização de menor vale para crianças. Quem aceita por um menor é o responsável dele.
 */
export function checkConsents(
  consents: CreateOrderRequest['consents'],
  holders: readonly string[],
  people: ReadonlyMap<string, ResolvedPerson>,
  guardians: ReadonlyMap<string, Guardian>,
  documents: readonly RequiredDocument[],
): { records: ConsentToRecord[]; errors: ProblemFieldError[] } {
  const errors: ProblemFieldError[] = [];
  const byVersion = new Map(documents.map((d) => [d.versionId, d]));
  const given = new Map<string, string>(); // `${ref}:${versionId}` → grantedByRef
  consents.forEach((c, i) => {
    if (!byVersion.has(c.documentVersionId)) {
      errors.push({
        path: `consents.${i}.documentVersionId`,
        code: 'DOCUMENT_OUTDATED',
        message:
          'Este documento mudou ou não pertence ao evento. Recarregue a página e aceite a versão atual.',
      });
      return;
    }
    if (!holders.includes(c.participantRef)) {
      errors.push({
        path: `consents.${i}.participantRef`,
        code: 'REF_UNKNOWN',
        message: 'Pessoa não inscrita neste pedido.',
      });
      return;
    }
    given.set(`${c.participantRef}:${c.documentVersionId}`, c.grantedByRef);
  });

  const records: ConsentToRecord[] = [];
  const minorAuthorization = documents.find((d) => d.kind === 'MINOR_AUTHORIZATION');
  for (const ref of holders) {
    const who = people.get(ref)!;
    const expectedGrantor = who.age >= ADULT_AGE ? ref : guardians.get(ref)?.ref;
    if (!expectedGrantor) continue; // falta de responsável já foi apontada
    if (who.age < CHILD_AGE && !minorAuthorization) {
      errors.push({
        path: `people.${ref}`,
        code: 'MINOR_AUTHORIZATION_MISSING',
        message:
          'Este evento ainda não publicou a autorização para menores de 12 anos; a inscrição não pode ser feita.',
      });
    }
    for (const doc of documents) {
      const required = doc.kind !== 'MINOR_AUTHORIZATION' || who.age < CHILD_AGE;
      const grantor = given.get(`${ref}:${doc.versionId}`);
      if (grantor === undefined) {
        if (required) {
          errors.push({
            path: `consents`,
            code: 'CONSENT_REQUIRED',
            message: `Falta aceitar "${doc.title}" por ${who.person.fullName}.`,
          });
        }
        continue;
      }
      if (grantor !== expectedGrantor) {
        errors.push({
          path: 'consents',
          code: 'CONSENT_GRANTOR',
          message:
            who.age >= ADULT_AGE
              ? `"${doc.title}" deve ser aceito pela própria pessoa (${who.person.fullName}).`
              : `"${doc.title}" por ${who.person.fullName} deve ser aceito pelo responsável.`,
        });
        continue;
      }
      records.push({ participantRef: ref, grantedByRef: grantor, document: doc });
    }
  }
  return { records, errors };
}

/** "Maria Souza" → "Maria S.": o link do pedido mostra só isto (API §4.1). */
export function shortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length === 1) return parts[0]!;
  return `${parts[0]} ${parts[parts.length - 1]![0]!.toUpperCase()}.`;
}

/** Documento para a lista sem permissão de ver o completo (RBAC §5): CPF `***.456.789-**`. */
export function maskDocument(type: string, value: string): string {
  if (type === 'CPF') {
    const d = value.replace(/\D/g, '');
    return d.length === 11 ? `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**` : '***';
  }
  return value.length <= 4 ? '***' : `${'*'.repeat(value.length - 3)}${value.slice(-3)}`;
}

/** Código público da inscrição (DATABASE §9): `CDC27-004821`. */
export const registrationCode = (prefix: string, value: number) =>
  `${prefix}-${String(value).padStart(6, '0')}`;
