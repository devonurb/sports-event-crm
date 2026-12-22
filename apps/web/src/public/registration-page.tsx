import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { formatMoney, isValidCpf } from '@crm/shared-types';
import type {
  CreateOrderRequest,
  PublicFormResponse,
  PublicOrderResponse,
  QuoteResponse,
} from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { ApiProblem, call, problemMessage } from '../lib/problem.js';
import { rememberOrderToken } from './order-page.js';
import { publicKeys, usePublicEvent } from './public-event-page.js';

/** Idade completa hoje (só para a interface decidir se pede responsável; o servidor recalcula). */
export function ageToday(birthDate: string, today = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < mo || (today.getMonth() + 1 === mo && today.getDate() < d)) age--;
  return age;
}

export interface PersonDraft {
  fullName: string;
  birthDate: string;
  sportSex: string;
  email: string;
  phone: string;
  documentType: 'CPF' | 'PASSPORT';
  documentNumber: string;
}

interface MemberDraft {
  key: number;
  isSelf: boolean;
  person: PersonDraft;
  relationship: 'MAE' | 'PAI' | 'TUTOR' | 'OUTRO';
  role: 'ATHLETE' | 'CAPTAIN' | 'STAFF';
  staffRole: string;
  answers: Record<string, string | boolean>;
}

export const emptyPerson = (sportSex = ''): PersonDraft => ({
  fullName: '',
  birthDate: '',
  sportSex,
  email: '',
  phone: '',
  documentType: 'CPF',
  documentNumber: '',
});

let nextKey = 1;
const newMember = (
  isSelf: boolean,
  sportSex: string,
  role: MemberDraft['role'] = 'ATHLETE',
): MemberDraft => ({
  key: nextKey++,
  isSelf,
  person: emptyPerson(sportSex),
  relationship: 'MAE',
  role,
  staffRole: '',
  answers: {},
});

/** Pessoa da API a partir do rascunho; campos vazios ficam de fora. */
export function toPerson(p: PersonDraft, withSportSex: boolean) {
  return {
    fullName: p.fullName.trim(),
    birthDate: p.birthDate,
    ...(withSportSex && p.sportSex && { sportSex: p.sportSex }),
    ...(p.email.trim() && { email: p.email.trim() }),
    ...(p.phone.trim() && { phone: p.phone.replace(/[^\d+]/g, '') }),
    document: { type: p.documentType, number: p.documentNumber.trim() },
  };
}

/** Conferências locais, para o erro aparecer antes do envio; o servidor confere tudo de novo. */
export function personProblems(
  p: PersonDraft,
  label: string,
  opts: { emailRequired?: boolean } = {},
): string[] {
  const out: string[] = [];
  if (p.fullName.trim().length < 3) out.push(`${label}: informe o nome completo.`);
  if (ageToday(p.birthDate) === null) out.push(`${label}: informe a data de nascimento.`);
  if (opts.emailRequired && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email.trim()))
    out.push(`${label}: informe um e-mail válido.`);
  if (p.documentType === 'CPF' && !isValidCpf(p.documentNumber)) out.push(`${label}: CPF inválido.`);
  if (p.documentType === 'PASSPORT' && !/^[A-Za-z0-9]{5,20}$/.test(p.documentNumber.trim()))
    out.push(`${label}: passaporte inválido.`);
  return out;
}

export function PersonFields({
  id,
  value,
  onChange,
  sportSexValues,
  emailRequired,
}: {
  id: string;
  value: PersonDraft;
  onChange: (p: PersonDraft) => void;
  sportSexValues: readonly string[];
  emailRequired?: boolean;
}) {
  const set = <K extends keyof PersonDraft>(k: K, v: PersonDraft[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="person-fields">
      <div className="field">
        <label htmlFor={`${id}-name`}>Nome completo</label>
        <input
          id={`${id}-name`}
          autoComplete="name"
          value={value.fullName}
          onChange={(e) => set('fullName', e.target.value)}
          required
        />
      </div>
      <div className="inline-fields">
        <div className="field">
          <label htmlFor={`${id}-birth`}>Data de nascimento</label>
          <input
            id={`${id}-birth`}
            type="date"
            value={value.birthDate}
            onChange={(e) => set('birthDate', e.target.value)}
            required
          />
        </div>
        {sportSexValues.length > 0 && (
          <div className="field">
            <label htmlFor={`${id}-sex`}>Sexo esportivo</label>
            <select id={`${id}-sex`} value={value.sportSex} onChange={(e) => set('sportSex', e.target.value)}>
              {sportSexValues.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="inline-fields">
        <div className="field">
          <label htmlFor={`${id}-doctype`}>Documento</label>
          <select
            id={`${id}-doctype`}
            value={value.documentType}
            onChange={(e) => set('documentType', e.target.value as PersonDraft['documentType'])}
          >
            <option value="CPF">CPF</option>
            <option value="PASSPORT">Passaporte (estrangeiro)</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-doc`}>
            {value.documentType === 'CPF' ? 'Número do CPF' : 'Número do passaporte'}
          </label>
          <input
            id={`${id}-doc`}
            inputMode={value.documentType === 'CPF' ? 'numeric' : 'text'}
            value={value.documentNumber}
            onChange={(e) => set('documentNumber', e.target.value)}
            required
          />
        </div>
      </div>
      <div className="inline-fields">
        <div className="field">
          <label htmlFor={`${id}-email`}>E-mail{emailRequired ? '' : ' (opcional)'}</label>
          <input
            id={`${id}-email`}
            type="email"
            autoComplete="email"
            value={value.email}
            onChange={(e) => set('email', e.target.value)}
            required={emailRequired}
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-phone`}>Celular (opcional)</label>
          <input
            id={`${id}-phone`}
            type="tel"
            autoComplete="tel"
            value={value.phone}
            onChange={(e) => set('phone', e.target.value)}
          />
        </div>
      </div>
    </div>
  );
}

type FormField = PublicFormResponse[number]['fields'][number];

export function AnswerFields({
  id,
  fields,
  answers,
  onChange,
}: {
  id: string;
  fields: readonly FormField[];
  answers: Record<string, string | boolean>;
  onChange: (a: Record<string, string | boolean>) => void;
}) {
  const visible = fields.filter((f) => f.type !== 'FILE');
  if (visible.length === 0) return null;
  return (
    <fieldset className="answers">
      <legend>Informações pedidas pelo organizador</legend>
      {visible.map((f) => {
        const fid = `${id}-f-${f.key}`;
        const value = answers[f.key];
        const set = (v: string | boolean) => onChange({ ...answers, [f.key]: v });
        const label = `${f.label}${f.required ? '' : ' (opcional)'}`;
        const hint =
          f.dataClass === 'HEALTH' ? (
            <p className="hint">Dado de saúde: guardado cifrado e visto só pela equipe médica.</p>
          ) : null;
        if (f.type === 'BOOLEAN') {
          return (
            <div className="checkbox" key={f.key}>
              <input
                id={fid}
                type="checkbox"
                checked={value === true}
                onChange={(e) => set(e.target.checked)}
              />
              <label htmlFor={fid}>{label}</label>
              {hint}
            </div>
          );
        }
        return (
          <div className="field" key={f.key}>
            <label htmlFor={fid}>{label}</label>
            {f.options ? (
              <select
                id={fid}
                value={typeof value === 'string' ? value : ''}
                onChange={(e) => set(e.target.value)}
                required={f.required}
              >
                <option value="">Escolha…</option>
                {f.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={fid}
                type={f.type === 'NUMBER' ? 'number' : f.type === 'DATE' ? 'date' : 'text'}
                value={typeof value === 'string' ? value : ''}
                onChange={(e) => set(e.target.value)}
                required={f.required}
              />
            )}
            {hint}
          </div>
        );
      })}
    </fieldset>
  );
}

/** Respostas no formato da API: número como número, vazio fora. */
export function toAnswers(fields: readonly FormField[], answers: Record<string, string | boolean>) {
  const out: Record<string, string | number | boolean> = {};
  for (const f of fields) {
    const v = answers[f.key];
    if (v === undefined || v === '') continue;
    out[f.key] = f.type === 'NUMBER' && typeof v === 'string' ? Number(v) : v;
  }
  return out;
}

function useForm(slug: string) {
  const client = useApi();
  return useQuery({
    queryKey: [...publicKeys.event(slug), 'form'],
    queryFn: () =>
      call(
        client.GET('/api/v1/public/events/{slug}/form', { params: { path: { slug } } }),
      ) as Promise<PublicFormResponse>,
    staleTime: 60_000,
  });
}

function ErrorSummary({ messages }: { messages: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (messages.length > 0) ref.current?.focus();
  }, [messages]);
  if (messages.length === 0) return null;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      className="form-alert error-summary"
      aria-labelledby="error-summary-title"
    >
      <p id="error-summary-title">
        <strong>Revise antes de continuar:</strong>
      </p>
      <ul>
        {messages.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
    </div>
  );
}

const RELATIONSHIPS = {
  MAE: 'Mãe',
  PAI: 'Pai',
  TUTOR: 'Tutor(a) legal',
  OUTRO: 'Outro responsável legal',
} as const;

/**
 * Inscrição pública (S5-09; PRD RF20–RF27): divisão → participantes → informações → aceites → revisão. Pensada
 * primeiro para celular: uma coluna, campos grandes, erros reunidos num resumo que recebe o foco. Preço,
 * categoria e vagas são decididos no servidor; a revisão mostra a cotação antes de confirmar.
 */
export function RegistrationPage() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const client = useApi();
  const event = usePublicEvent(slug);
  const form = useForm(slug);
  const e = event.data;

  const [divisionId, setDivisionId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [teamName, setTeamName] = useState('');
  const [buyer, setBuyer] = useState<PersonDraft>(emptyPerson());
  const [members, setMembers] = useState<MemberDraft[]>([]);
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [couponCode, setCouponCode] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [sending, setSending] = useState(false);
  // Uma chave por tentativa de pedido: reenvio após falha de rede repete a mesma (API §2.6).
  const idempotencyKey = useRef(crypto.randomUUID());

  const open = useMemo(
    () => (e ? e.divisions.filter((d) => d.batch && d.availability !== 'SOLD_OUT') : []),
    [e],
  );
  const division = open.find((d) => d.id === divisionId) ?? open[0];
  const isTeam = division?.entryType === 'TEAM';
  const fields = form.data?.find((f) => f.divisionId === division?.id)?.fields ?? [];

  useEffect(() => {
    if (!e || !division) return;
    setBuyer((b) => (b.sportSex ? b : { ...b, sportSex: e.sportSexValues[0] ?? '' }));
    setMembers((m) =>
      m.length > 0 ? m : [newMember(!isTeam, e.sportSexValues[0] ?? '', isTeam ? 'CAPTAIN' : 'ATHLETE')],
    );
  }, [e, division, isTeam]);

  if (event.isPending || form.isPending)
    return (
      <main className="page">
        <p role="status">Carregando…</p>
      </main>
    );
  if (event.isError || !e) {
    return (
      <main className="page">
        <h1>Evento não encontrado</h1>
        <p>{problemMessage(event.error)}</p>
        <Link to="/">Voltar ao início</Link>
      </main>
    );
  }
  if (e.situation !== 'OPEN' || !division) {
    return (
      <main className="page">
        <h1>{e.name}</h1>
        <p>As inscrições não estão abertas agora.</p>
        <Link to={`/e/${slug}`}>Voltar ao evento</Link>
      </main>
    );
  }

  const sexes = e.sportSexValues;
  const update = (key: number, patch: Partial<MemberDraft>) =>
    setMembers((all) => all.map((m) => (m.key === key ? { ...m, ...patch } : m)));
  const personOf = (m: MemberDraft) => (m.isSelf ? buyer : m.person);
  const refOf = (m: MemberDraft) => (m.isSelf ? 'self' : `p${m.key}`);
  const minors = members.filter((m) => {
    const age = ageToday(personOf(m).birthDate);
    return !m.isSelf && age !== null && age < 18;
  });
  const hasChild = members.some((m) => {
    const age = ageToday(personOf(m).birthDate);
    return age !== null && age < 12;
  });
  const documents = e.documents.filter((d) => d.kind !== 'MINOR_AUTHORIZATION' || hasChild);

  const buildRequest = (): CreateOrderRequest => {
    const items: CreateOrderRequest['items'] = [
      {
        divisionId: division.id,
        ...(categoryId && { categoryId }),
        ...(isTeam && { teamName: teamName.trim() }),
        participants: members.map((m) => {
          const age = ageToday(personOf(m).birthDate);
          return {
            ref: refOf(m),
            ...(!m.isSelf && { person: toPerson(m.person, sexes.length > 0) }),
            ...(!m.isSelf &&
              age !== null &&
              age < 18 && { guardian: { ref: 'self', relationship: m.relationship } }),
            ...(isTeam && { role: m.role }),
            ...(m.role === 'STAFF' && { staffRole: m.staffRole.trim() }),
            answers: toAnswers(fields, m.answers),
          };
        }),
      },
    ];
    const consents = members.flatMap((m) => {
      const age = ageToday(personOf(m).birthDate) ?? 0;
      return documents
        .filter((d) => d.kind !== 'MINOR_AUTHORIZATION' || age < 12)
        .map((d) => ({
          documentVersionId: d.versionId,
          participantRef: refOf(m),
          grantedByRef: age >= 18 ? refOf(m) : 'self',
        }));
    });
    return {
      buyer: { ...toPerson(buyer, sexes.length > 0), email: buyer.email.trim() },
      items,
      consents,
      marketingOptIn,
      paymentMethodHint: 'PIX',
      ...(couponCode.trim() && { couponCode: couponCode.trim() }),
    } as CreateOrderRequest;
  };

  const localProblems = (): string[] => {
    const out = personProblems(buyer, 'Seus dados', { emailRequired: true });
    const buyerAge = ageToday(buyer.birthDate);
    if (buyerAge !== null && buyerAge < 18) out.push('Quem faz a inscrição precisa ter 18 anos ou mais.');
    if (isTeam && teamName.trim().length < 2) out.push('Informe o nome da equipe.');
    members.forEach((m, i) => {
      const label = isTeam ? `Integrante ${i + 1}` : 'Participante';
      if (!m.isSelf) out.push(...personProblems(m.person, label));
      if (m.role === 'STAFF' && !m.staffRole.trim())
        out.push(`${label}: informe a função na comissão técnica.`);
      for (const f of fields) {
        if (f.required && f.type !== 'FILE' && (m.answers[f.key] === undefined || m.answers[f.key] === ''))
          out.push(`${label}: preencha "${f.label}".`);
      }
    });
    if (documents.some((d) => !accepted.has(d.versionId)))
      out.push('Aceite os documentos do evento para continuar.');
    return out;
  };

  const review = async (ev: FormEvent) => {
    ev.preventDefault();
    const local = localProblems();
    setProblems(local);
    setQuote(null);
    if (local.length > 0) return;
    try {
      setQuote(
        (await call(
          client.POST('/api/v1/public/events/{slug}/quote', {
            params: { path: { slug } },
            body: {
              items: [{ divisionId: division.id }],
              ...(couponCode.trim() && { couponCode: couponCode.trim() }),
            },
          }),
        )) as QuoteResponse,
      );
    } catch (error) {
      setProblems([problemMessage(error)]);
    }
  };

  const confirm = async () => {
    setSending(true);
    setProblems([]);
    const body = buildRequest();
    const send = () =>
      call(
        client.POST('/api/v1/public/events/{slug}/orders', {
          params: { path: { slug } },
          headers: { 'Idempotency-Key': idempotencyKey.current },
          body,
        } as never),
      ) as Promise<PublicOrderResponse>;
    try {
      // Pico de acesso (503) ou pedido ainda em processamento (409 da chave): espera o Retry-After e repete com a
      // mesma chave, até 4 vezes. Nada é cobrado nem reservado duas vezes (API §2.6).
      let order: PublicOrderResponse | undefined;
      for (let attempt = 1; !order; attempt++) {
        try {
          order = await send();
        } catch (error) {
          const retryable =
            error instanceof ApiProblem &&
            (error.code === 'SERVICE_UNAVAILABLE' || error.code === 'IDEMPOTENCY_KEY_IN_USE') &&
            attempt < 4;
          if (!retryable) throw error;
          const seconds = (error as ApiProblem).retryAfterSeconds ?? 2;
          await new Promise((r) => setTimeout(r, seconds * 1000 * (1 + Math.random())));
        }
      }
      rememberOrderToken(order.publicToken);
      void navigate('/pedido', { replace: true });
    } catch (error) {
      const fieldMessages = error instanceof ApiProblem ? error.errors.map((x) => x.message) : [];
      setProblems(fieldMessages.length > 0 ? fieldMessages : [problemMessage(error)]);
      setQuote(null);
      // A chave só é trocada quando o servidor recusou de fato; falha de rede ou sobrecarga reenvia a mesma.
      if (!(
        error instanceof ApiProblem &&
        ['NETWORK_ERROR', 'SERVICE_UNAVAILABLE', 'IDEMPOTENCY_KEY_IN_USE'].includes(error.code)
      ))
        idempotencyKey.current = crypto.randomUUID();
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="page registration">
      <p>
        <Link to={`/e/${slug}`}>← {e.name}</Link>
      </p>
      <h1>Inscrição</h1>
      <ErrorSummary messages={problems} />
      <form onSubmit={(ev) => void review(ev)} noValidate>
        <fieldset className="card">
          <legend>1. Divisão</legend>
          <div className="field">
            <label htmlFor="rg-division">Divisão</label>
            <select
              id="rg-division"
              value={division.id}
              onChange={(ev) => {
                setDivisionId(ev.target.value);
                setCategoryId('');
                setMembers([]);
                setQuote(null);
              }}
            >
              {open.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.batch!.price.amount === 0 ? 'gratuito' : formatMoney(d.batch!.price)}
                </option>
              ))}
            </select>
          </div>
          {division.entryCategories.length > 0 && (
            <div className="field">
              <label htmlFor="rg-category">Categoria de inscrição</label>
              <select id="rg-category" value={categoryId} onChange={(ev) => setCategoryId(ev.target.value)}>
                <option value="">Escolher automaticamente</option>
                {division.entryCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <p className="hint">A faixa etária e o sexo esportivo são conferidos no envio.</p>
            </div>
          )}
          {isTeam && (
            <div className="field">
              <label htmlFor="rg-team">Nome da equipe</label>
              <input id="rg-team" value={teamName} onChange={(ev) => setTeamName(ev.target.value)} required />
            </div>
          )}
        </fieldset>

        <fieldset className="card">
          <legend>2. Seus dados</legend>
          <p className="hint">
            Quem faz a inscrição e recebe os e-mails do pedido. Precisa ter 18 anos ou mais.
          </p>
          <PersonFields
            id="rg-buyer"
            value={buyer}
            onChange={setBuyer}
            sportSexValues={sexes}
            emailRequired
          />
        </fieldset>

        <fieldset className="card">
          <legend>3. {isTeam ? 'Integrantes' : 'Quem vai participar'}</legend>
          {members.map((m, i) => {
            const label = isTeam ? `Integrante ${i + 1}` : 'Participante';
            const age = ageToday(personOf(m).birthDate);
            return (
              <section key={m.key} className="member" aria-label={label}>
                {isTeam && <h3>{label}</h3>}
                <div className="radio-group" role="radiogroup" aria-label={`${label}: quem é`}>
                  <label>
                    <input
                      type="radio"
                      name={`who-${m.key}`}
                      checked={m.isSelf}
                      disabled={!m.isSelf && members.some((x) => x.isSelf)}
                      onChange={() => update(m.key, { isSelf: true })}
                    />{' '}
                    Sou eu
                  </label>
                  <label>
                    <input
                      type="radio"
                      name={`who-${m.key}`}
                      checked={!m.isSelf}
                      onChange={() => update(m.key, { isSelf: false })}
                    />{' '}
                    Outra pessoa
                  </label>
                </div>
                {!m.isSelf && (
                  <PersonFields
                    id={`rg-m${m.key}`}
                    value={m.person}
                    onChange={(p) => update(m.key, { person: p })}
                    sportSexValues={sexes}
                  />
                )}
                {!m.isSelf && age !== null && age < 18 && (
                  <div className="field">
                    <label htmlFor={`rg-m${m.key}-rel`}>Você é responsável legal por esta pessoa como</label>
                    <select
                      id={`rg-m${m.key}-rel`}
                      value={m.relationship}
                      onChange={(ev) =>
                        update(m.key, { relationship: ev.target.value as MemberDraft['relationship'] })
                      }
                    >
                      {Object.entries(RELATIONSHIPS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                    <p className="hint">
                      Menores de 18 anos só se inscrevem com o responsável legal, que aceita os documentos por
                      eles.
                    </p>
                  </div>
                )}
                {isTeam && (
                  <div className="inline-fields">
                    <div className="field">
                      <label htmlFor={`rg-m${m.key}-role`}>Papel</label>
                      <select
                        id={`rg-m${m.key}-role`}
                        value={m.role}
                        onChange={(ev) => update(m.key, { role: ev.target.value as MemberDraft['role'] })}
                      >
                        <option value="CAPTAIN">Capitão(ã)</option>
                        <option value="ATHLETE">Atleta</option>
                        <option value="STAFF">Comissão técnica</option>
                      </select>
                    </div>
                    {m.role === 'STAFF' && (
                      <div className="field">
                        <label htmlFor={`rg-m${m.key}-staff`}>Função</label>
                        <input
                          id={`rg-m${m.key}-staff`}
                          value={m.staffRole}
                          onChange={(ev) => update(m.key, { staffRole: ev.target.value })}
                        />
                      </div>
                    )}
                  </div>
                )}
                {m.role !== 'STAFF' && (
                  <AnswerFields
                    id={`rg-m${m.key}`}
                    fields={fields}
                    answers={m.answers}
                    onChange={(a) => update(m.key, { answers: a })}
                  />
                )}
                {isTeam && members.length > 1 && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => setMembers((all) => all.filter((x) => x.key !== m.key))}
                  >
                    Remover {label.toLowerCase()}
                  </button>
                )}
              </section>
            );
          })}
          {isTeam && (
            <button
              type="button"
              onClick={() => setMembers((all) => [...all, newMember(false, sexes[0] ?? '')])}
            >
              Adicionar integrante
            </button>
          )}
          {isTeam && (
            <p className="hint">
              Dá para completar a equipe depois, pelo link do pedido, até o prazo do organizador.
            </p>
          )}
        </fieldset>

        <fieldset className="card">
          <legend>4. Aceites</legend>
          {minors.length > 0 && (
            <p className="hint">Você aceita em nome dos menores pelos quais é responsável.</p>
          )}
          {members.some((m) => !m.isSelf && (ageToday(m.person.birthDate) ?? 0) >= 18) && (
            <p className="hint">
              Ao inscrever outro adulto, você declara que ele leu e aceita os documentos abaixo.
            </p>
          )}
          {documents.map((d) => (
            <div className="checkbox" key={d.versionId}>
              <input
                id={`rg-doc-${d.versionId}`}
                type="checkbox"
                checked={accepted.has(d.versionId)}
                onChange={(ev) => {
                  const next = new Set(accepted);
                  if (ev.target.checked) next.add(d.versionId);
                  else next.delete(d.versionId);
                  setAccepted(next);
                }}
              />
              <label htmlFor={`rg-doc-${d.versionId}`}>
                Li e aceito: {d.title} (<Link to={`/e/${slug}#documentos`}>ler</Link>)
              </label>
            </div>
          ))}
          <div className="checkbox">
            <input
              id="rg-marketing"
              type="checkbox"
              checked={marketingOptIn}
              onChange={(ev) => setMarketingOptIn(ev.target.checked)}
            />
            <label htmlFor="rg-marketing">
              Quero receber novidades da organização por e-mail (opcional).
            </label>
          </div>
          <div className="field">
            <label htmlFor="rg-coupon">Cupom (opcional)</label>
            <input
              id="rg-coupon"
              value={couponCode}
              onChange={(ev) => setCouponCode(ev.target.value.toUpperCase())}
            />
          </div>
        </fieldset>

        {!quote && <button type="submit">Revisar inscrição</button>}
      </form>

      {quote && (
        <section className="card" aria-labelledby="review-title">
          <h2 id="review-title">5. Revisão</h2>
          <p>
            {division.name}
            {isTeam ? ` · Equipe ${teamName}` : ''} · {members.map((m) => personOf(m).fullName).join(', ')}
          </p>
          <dl className="quote" aria-label="Valores">
            <dt>Inscrição</dt>
            <dd>{formatMoney(quote.subtotal)}</dd>
            {quote.discount.amount > 0 && (
              <>
                <dt>Desconto</dt>
                <dd>− {formatMoney(quote.discount)}</dd>
              </>
            )}
            {quote.serviceFee.amount > 0 && (
              <>
                <dt>Taxa de serviço</dt>
                <dd>{formatMoney(quote.serviceFee)}</dd>
              </>
            )}
            <dt>Total</dt>
            <dd>
              <strong>{formatMoney(quote.total)}</strong>
            </dd>
          </dl>
          <p className="hint">
            {quote.total.amount === 0
              ? 'Inscrição gratuita: confirmada na hora.'
              : 'A vaga fica reservada por um tempo limitado até o pagamento.'}
          </p>
          <div className="actions">
            <button type="button" disabled={sending} onClick={() => void confirm()}>
              {sending ? 'Enviando…' : 'Confirmar inscrição'}
            </button>
            <button type="button" className="secondary" disabled={sending} onClick={() => setQuote(null)}>
              Voltar e editar
            </button>
          </div>
        </section>
      )}
    </main>
  );
}
