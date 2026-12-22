import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { DivisionResponse, FormFieldResponse, TestProfileResponse } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { FormAlert } from '../lib/fields.js';
import { call, problemMessage } from '../lib/problem.js';
import { useCan, useOrg } from '../org/org-context.js';
import { STATUS_LABELS } from './events-page.js';
import { FormFieldsSection } from './form-fields-section.js';
import { CouponsSection, DocumentsSection, PublicationSection } from './pricing-sections.js';
import {
  useDivisions,
  useEvent,
  useFormFields,
  useInvalidateStructure,
  useStructureCheck,
} from './use-events.js';
import { formatInZone } from './zoned-time.js';

/** Painel de verificação (S3-02): o que bloqueia salvar e os avisos, por divisão. */
export function StructureCheckPanel({ eventId }: { eventId: string }) {
  const me = useOrg();
  const check = useStructureCheck(me.organization.slug, eventId);
  if (check.isPending) return <p role="status">Verificando…</p>;
  if (check.isError) return <p role="alert">{problemMessage(check.error)}</p>;
  const issues = check.data.divisions.flatMap((d) => d.issues.map((i) => ({ ...i, division: d.name })));
  return (
    <section className="card" aria-labelledby="check-title">
      <h2 id="check-title">Verificação da estrutura</h2>
      {issues.length === 0 ? (
        <p role="status" className="badge ok">
          Nenhum problema encontrado.
        </p>
      ) : (
        <ul className="issues">
          {issues.map((i, n) => (
            <li key={n}>
              <span className={`badge ${i.severity === 'BLOCK' ? 'danger' : 'warn'}`}>
                {i.severity === 'BLOCK' ? 'Bloqueia' : 'Aviso'}
              </span>{' '}
              <strong>{i.division}:</strong> {i.message}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** "Testar perfil" (PRD RF22): onde uma pessoa cairia, com os motivos. Nada é gravado. */
export function TestProfilePanel({
  eventId,
  sportSexValues,
  fields,
}: {
  eventId: string;
  sportSexValues: string[];
  fields: FormFieldResponse[];
}) {
  const me = useOrg();
  const client = useApi();
  const [birthDate, setBirthDate] = useState('');
  const [sportSex, setSportSex] = useState(sportSexValues[0] ?? '');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<TestProfileResponse | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const ruleFields = fields.filter((f) => f.usableInRules);

  const run = async () => {
    setFailure(null);
    const values: Record<string, string | number | boolean> = {};
    for (const f of ruleFields) {
      const raw = answers[f.key];
      if (raw === undefined || raw === '') continue;
      values[f.key] =
        f.type === 'NUMBER' || f.type === 'DECIMAL'
          ? Number(raw)
          : f.type === 'BOOLEAN'
            ? raw === 'true'
            : raw;
    }
    try {
      setResult(
        (await call(
          client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/structure/test-profile', {
            params: { path: { orgSlug: me.organization.slug, eventId } },
            body: { ...(birthDate && { birthDate }), ...(sportSex && { sportSex }), fields: values },
          }),
        )) as TestProfileResponse,
      );
    } catch (error) {
      setFailure(problemMessage(error));
    }
  };

  return (
    <section className="card" aria-labelledby="test-title">
      <h2 id="test-title">Testar perfil</h2>
      <FormAlert message={failure} />
      <div className="inline-fields">
        <div className="field">
          <label htmlFor="tp-birth">Data de nascimento</label>
          <input id="tp-birth" type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="tp-sex">Sexo esportivo</label>
          <select id="tp-sex" value={sportSex} onChange={(e) => setSportSex(e.target.value)}>
            {sportSexValues.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>
        {ruleFields.map((f) => (
          <div className="field" key={f.key}>
            <label htmlFor={`tp-${f.key}`}>{f.label}</label>
            {f.type === 'SELECT' || f.type === 'BOOLEAN' ? (
              <select
                id={`tp-${f.key}`}
                value={answers[f.key] ?? ''}
                onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value })}
              >
                <option value="">—</option>
                {(f.type === 'BOOLEAN' ? ['true', 'false'] : (f.options ?? [])).map((o) => (
                  <option key={o} value={o}>
                    {o === 'true' ? 'sim' : o === 'false' ? 'não' : o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={`tp-${f.key}`}
                type={f.type === 'TEXT' ? 'text' : 'number'}
                step="any"
                value={answers[f.key] ?? ''}
                onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value })}
              />
            )}
          </div>
        ))}
      </div>
      <button type="button" onClick={() => void run()}>
        Testar
      </button>
      {result && (
        <ul className="assessment" aria-label="Resultado">
          {result.map((d) => (
            <li key={d.id}>
              <strong>{d.name}</strong>:{' '}
              {d.eligible ? (
                <>
                  <span className="badge ok">pode se inscrever</span>{' '}
                  {d.categories
                    .filter((c) => c.eligible)
                    .map((c) => c.name)
                    .join(', ') || 'nenhuma categoria'}
                </>
              ) : (
                <>
                  <span className="badge warn">não pode</span> {d.reasons.map((r) => r.message).join('; ')}
                </>
              )}
              <span className="hint">
                {' '}
                (idade calculada em {d.referenceDate.split('-').reverse().join('/')})
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DivisionsSection({ eventId, divisions }: { eventId: string; divisions: DivisionResponse[] }) {
  const me = useOrg();
  const client = useApi();
  const canEdit = useCan('events.update');
  const invalidate = useInvalidateStructure(me.organization.slug, eventId);
  const [name, setName] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const base = `/o/${me.organization.slug}/eventos/${eventId}/divisoes`;
  const add = async () => {
    setFailure(null);
    try {
      await call(
        client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/divisions', {
          params: { path: { orgSlug: me.organization.slug, eventId } },
          body: { name, entryType: 'INDIVIDUAL', ageReference: 'EVENT_DATE' },
        }),
      );
      setName('');
      await invalidate();
    } catch (error) {
      setFailure(problemMessage(error));
    }
  };
  return (
    <section className="card" aria-labelledby="divisions-title">
      <h2 id="divisions-title">Divisões</h2>
      {divisions.length === 0 && <p className="hint">Nenhuma divisão ainda.</p>}
      <ul>
        {divisions.map((d) => (
          <li key={d.id}>
            <Link to={`${base}/${d.id}`}>{d.name}</Link>{' '}
            <span className="hint">
              {d.categories.length} categoria{d.categories.length === 1 ? '' : 's'}
              {d.capacity ? ` · ${d.capacity} vagas` : ''}
            </span>
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="actions">
          <label htmlFor="new-division" className="visually-hidden">
            Nome da nova divisão
          </label>
          <input
            id="new-division"
            placeholder="Nova divisão (ex.: 21 km)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="button" className="secondary" disabled={!name.trim()} onClick={() => void add()}>
            Adicionar divisão
          </button>
        </div>
      )}
      <FormAlert message={failure} />
    </section>
  );
}

export function EventPage() {
  const me = useOrg();
  const { eventId = '' } = useParams();
  const slug = me.organization.slug;
  const event = useEvent(slug, eventId);
  const divisions = useDivisions(slug, eventId);
  const fields = useFormFields(slug, eventId);
  const canReadRegistrations = useCan('registrations.read');

  if (event.isPending) return <p role="status">Carregando…</p>;
  if (event.isError) return <p role="alert">{problemMessage(event.error)}</p>;
  const e = event.data;
  return (
    <>
      <header className="page-header">
        <h1>{e.name}</h1>
        <span className="badge">{STATUS_LABELS[e.status]}</span>
      </header>
      <p>
        {e.sport.name} · {formatInZone(e.startsAt, e.timezone)} · {e.venue.name}, {e.venue.city}/
        {e.venue.state}
      </p>
      <p className="hint">
        Inscrições de {formatInZone(e.registrationOpensAt, e.timezone)} a{' '}
        {formatInZone(e.registrationClosesAt, e.timezone)}. Endereço público: /e/{e.slug}
      </p>
      {canReadRegistrations && (
        <nav className="actions" aria-label="Atalhos do evento">
          <Link to={`/o/${slug}/eventos/${eventId}/inscricoes`}>Inscrições</Link>
        </nav>
      )}
      <PublicationSection event={e} />
      {divisions.data && <DivisionsSection eventId={eventId} divisions={divisions.data} />}
      {fields.data && (
        <FormFieldsSection eventId={eventId} fields={fields.data} divisions={divisions.data ?? []} />
      )}
      <DocumentsSection eventId={eventId} />
      <CouponsSection eventId={eventId} />
      <StructureCheckPanel eventId={eventId} />
      {fields.data && (
        <TestProfilePanel eventId={eventId} sportSexValues={e.sportSexValues} fields={fields.data} />
      )}
    </>
  );
}
