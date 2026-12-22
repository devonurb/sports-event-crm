import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { formatMoney } from '@crm/shared-types';
import type { PublicOrderResponse } from '@crm/validation';
import { formatInZone } from '../events/zoned-time.js';
import { useApi } from '../lib/api-context.js';
import { readHashToken } from '../lib/hash-token.js';
import { ApiProblem, call, problemMessage } from '../lib/problem.js';
import { usePublicEvent } from './public-event-page.js';
import {
  ageToday,
  emptyPerson,
  personProblems,
  PersonFields,
  toPerson,
  type PersonDraft,
} from './registration-page.js';

const STORAGE_KEY = 'crm:order-token';
const TOKEN = /^[A-Za-z0-9_-]{22,200}$/;

/**
 * O token do pedido é a chave de acesso (API §4.3). Vem no fragmento do link do e-mail ou da tela de inscrição e
 * fica só na aba (`sessionStorage`), fora da URL: não vai para histórico, logs nem Referer.
 */
export function rememberOrderToken(token: string) {
  sessionStorage.setItem(STORAGE_KEY, token);
}

function useOrderToken(): string | null {
  const [token] = useState(() => {
    const fromHash = readHashToken();
    if (fromHash && TOKEN.test(fromHash)) {
      rememberOrderToken(fromHash);
      return fromHash;
    }
    const stored = sessionStorage.getItem(STORAGE_KEY);
    return stored && TOKEN.test(stored) ? stored : null;
  });
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);
  return token;
}

const ORDER_STATUS = {
  OPEN: 'Aguardando pagamento',
  PAID: 'Pago',
  EXPIRED: 'Expirado',
  CANCELLED: 'Cancelado',
  PARTIALLY_REFUNDED: 'Reembolsado em parte',
  REFUNDED: 'Reembolsado',
} as const;

const REGISTRATION_STATUS: Record<string, string> = {
  PENDING: 'Aguardando pagamento',
  CONFIRMED: 'Confirmada',
  EXPIRED: 'Expirada',
  WAITLISTED: 'Lista de espera',
  CANCELLED: 'Cancelada',
  REFUND_PENDING: 'Reembolso em andamento',
  REFUNDED: 'Reembolsada',
  TRANSFERRED: 'Transferida',
};

const FLAG_TEXT: Record<string, string> = {
  TEAM_INVALID: 'A equipe ainda não cumpre as regras da divisão: complete até o prazo.',
  DATA_DIVERGENCE: 'Alguns dados diferem do cadastro já existente; o organizador vai conferir.',
};

function CheckinQr({ token, label }: { token: string; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void QRCode.toDataURL(token, { errorCorrectionLevel: 'M', margin: 2, width: 240 }).then((url) => {
      if (alive) setSrc(url);
    });
    return () => {
      alive = false;
    };
  }, [token]);
  return src ? <img src={src} width={200} height={200} alt={`QR Code de credenciamento: ${label}`} /> : null;
}

type Item = PublicOrderResponse['items'][number];

interface EventDocs {
  sportSexValues: string[];
  documents: { kind: string; title: string; versionId: string }[];
}

function AddMembers({ token, item, event }: { token: string; item: Item; event: EventDocs }) {
  const { sportSexValues } = event;
  const client = useApi();
  const queryClient = useQueryClient();
  const [person, setPerson] = useState<PersonDraft>(emptyPerson(sportSexValues[0] ?? ''));
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<string[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [relationship, setRelationship] = useState<'MAE' | 'PAI' | 'TUTOR' | 'OUTRO'>('MAE');
  const age = ageToday(person.birthDate);
  const docs = event.documents.filter((d) => d.kind !== 'MINOR_AUTHORIZATION' || (age !== null && age < 12));
  const submit = async () => {
    const local = personProblems(person, 'Integrante');
    if (docs.length > 0 && !accepted) local.push('Aceite os documentos do evento.');
    setMessages(local);
    setDone(null);
    if (local.length > 0) return;
    try {
      // Adultos: o comprador declara o aceite em nome da pessoa; menores entram com o comprador como responsável.
      await call(
        client.POST('/api/v1/public/orders/{token}/registrations/{code}/members', {
          params: { path: { token, code: item.registrationCode } },
          body: {
            participants: [
              {
                ref: 'm1',
                person: toPerson(person, sportSexValues.length > 0),
                ...(age !== null && age < 18 && { guardian: { ref: 'self', relationship } }),
              },
            ],
            consents: docs.map((d) => ({
              documentVersionId: d.versionId,
              participantRef: 'm1',
              grantedByRef: age !== null && age >= 18 ? 'm1' : 'self',
            })),
          },
        }),
      );
      setDone(`${person.fullName} entrou na equipe.`);
      setPerson(emptyPerson(sportSexValues[0] ?? ''));
      await queryClient.invalidateQueries({ queryKey: ['public', 'order'] });
    } catch (error) {
      const list = error instanceof ApiProblem ? error.errors.map((x) => x.message) : [];
      setMessages(list.length > 0 ? list : [problemMessage(error)]);
    }
  };
  if (!open)
    return (
      <button type="button" className="secondary" onClick={() => setOpen(true)}>
        Adicionar integrante
      </button>
    );
  return (
    <fieldset className="member">
      <legend>Novo integrante da equipe {item.teamName}</legend>
      {messages.length > 0 && (
        <ul role="alert" className="form-alert">
          {messages.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      {done && <p role="status">{done}</p>}
      <PersonFields
        id={`am-${item.registrationCode}`}
        value={person}
        onChange={setPerson}
        sportSexValues={sportSexValues}
      />
      {age !== null && age < 18 && (
        <div className="field">
          <label htmlFor={`am-${item.registrationCode}-rel`}>
            Você é responsável legal por esta pessoa como
          </label>
          <select
            id={`am-${item.registrationCode}-rel`}
            value={relationship}
            onChange={(e) => setRelationship(e.target.value as typeof relationship)}
          >
            <option value="MAE">Mãe</option>
            <option value="PAI">Pai</option>
            <option value="TUTOR">Tutor(a) legal</option>
            <option value="OUTRO">Outro responsável legal</option>
          </select>
        </div>
      )}
      {docs.length > 0 && (
        <div className="checkbox">
          <input
            id={`am-${item.registrationCode}-docs`}
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
          />
          <label htmlFor={`am-${item.registrationCode}-docs`}>
            {age !== null && age < 18
              ? 'Como responsável, li e aceito'
              : 'Declaro que esta pessoa leu e aceita'}
            : {docs.map((d) => d.title).join(', ')}
          </label>
        </div>
      )}
      <button type="button" onClick={() => void submit()}>
        Adicionar
      </button>
    </fieldset>
  );
}

/**
 * Página do pedido (S5-09): situação, prazo da reserva, valores e, nas inscrições confirmadas, o QR Code de
 * credenciamento. Enquanto aguarda pagamento, consulta de novo a cada 10 s.
 */
export function OrderPage() {
  const token = useOrderToken();
  const client = useApi();
  const order = useQuery({
    queryKey: ['public', 'order', token],
    enabled: token !== null,
    queryFn: () =>
      call(
        client.GET('/api/v1/public/orders/{token}', { params: { path: { token: token! } } }),
      ) as Promise<PublicOrderResponse>,
    refetchInterval: (q) => (q.state.data?.status === 'OPEN' ? 10_000 : false),
  });
  const hasTeam = order.data?.items.some((i) => i.teamName) ?? false;
  const event = usePublicEvent(order.data?.event.slug ?? '', hasTeam);

  if (!token)
    return (
      <main className="page">
        <h1>Pedido</h1>
        <p>Abra o pedido pelo link do e-mail que enviamos ao fazer a inscrição.</p>
      </main>
    );
  if (order.isPending)
    return (
      <main className="page">
        <p role="status">Carregando…</p>
      </main>
    );
  if (order.isError)
    return (
      <main className="page">
        <h1>Pedido não encontrado</h1>
        <p>{problemMessage(order.error)}</p>
      </main>
    );
  const o = order.data;
  const zone = o.event.timezone;
  return (
    <main className="page order">
      <h1>Pedido · {o.event.name}</h1>
      <p>
        <span className={`badge ${o.status === 'PAID' ? 'ok' : o.status === 'OPEN' ? 'warn' : ''}`}>
          {ORDER_STATUS[o.status]}
        </span>{' '}
        <Link to={`/e/${o.event.slug}`}>Página do evento</Link>
      </p>
      {o.status === 'OPEN' && o.expiresAt && (
        <p role="status">
          Vagas reservadas até {formatInZone(o.expiresAt, zone)} (horário do evento). O pagamento online entra
          na próxima etapa da plataforma; o organizador informa como pagar.
        </p>
      )}
      {o.status === 'EXPIRED' && (
        <p>O prazo de pagamento acabou e as vagas foram liberadas. Faça uma nova inscrição.</p>
      )}

      {o.items.map((item) => (
        <section
          key={item.registrationCode}
          className="card"
          aria-label={`Inscrição ${item.registrationCode}`}
        >
          <h2>
            {item.division}
            {item.category ? ` · ${item.category}` : ''}
          </h2>
          <p>
            <strong>{item.registrationCode}</strong> · {REGISTRATION_STATUS[item.status] ?? item.status}
          </p>
          <p>{item.teamName ? `Equipe ${item.teamName}` : item.participant}</p>
          {item.flags.map((f) =>
            FLAG_TEXT[f] ? (
              <p key={f} className="hint">
                {FLAG_TEXT[f]}
              </p>
            ) : null,
          )}
          {item.checkinToken && (
            <figure>
              <CheckinQr token={item.checkinToken} label={item.registrationCode} />
              <figcaption className="hint">Apresente no credenciamento. Não publique este código.</figcaption>
            </figure>
          )}
          {item.teamName && event.data && (item.status === 'PENDING' || item.status === 'CONFIRMED') && (
            <AddMembers token={token} item={item} event={event.data} />
          )}
        </section>
      ))}

      <dl className="quote" aria-label="Valores do pedido">
        <dt>Inscrições</dt>
        <dd>{formatMoney(o.subtotal)}</dd>
        {o.discount.amount > 0 && (
          <>
            <dt>Desconto</dt>
            <dd>− {formatMoney(o.discount)}</dd>
          </>
        )}
        {o.serviceFee.amount > 0 && (
          <>
            <dt>Taxa de serviço</dt>
            <dd>{formatMoney(o.serviceFee)}</dd>
          </>
        )}
        <dt>Total</dt>
        <dd>
          <strong>{formatMoney(o.total)}</strong>
        </dd>
      </dl>
    </main>
  );
}
