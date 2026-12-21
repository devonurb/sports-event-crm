import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { CategoryResponse, DivisionResponse } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { FormAlert } from '../lib/fields.js';
import { call, callEmpty, problemMessage } from '../lib/problem.js';
import { useCan, useOrg } from '../org/org-context.js';
import { StructureCheckPanel } from './event-page.js';
import { BatchesPanel } from './pricing-sections.js';
import { RuleBuilder, factOptions, toConditions, type AnyRule } from './rule-builder.js';
import { ifMatch, useDivisions, useEvent, useFormFields, useInvalidateStructure } from './use-events.js';

type Tab = 'who' | 'categories' | 'capacity';
const TABS: { id: Tab; label: string }[] = [
  { id: 'who', label: 'Quem pode' },
  { id: 'categories', label: 'Categorias' },
  { id: 'capacity', label: 'Vagas e preço' },
];

const AGE_REFERENCE_LABELS = {
  EVENT_DATE: 'Idade na data do evento',
  YEAR_END: 'Idade que completa no ano do evento',
  FIXED_DATE: 'Idade em uma data fixa',
} as const;

type FactList = ReturnType<typeof factOptions>;

/** Resumo legível de uma regra simples; regras avançadas aparecem como "regra avançada". */
function summary(rule: unknown, facts: FactList): string {
  const conditions = toConditions(rule);
  if (conditions === null) return 'regra avançada';
  if (conditions.length === 0) return 'qualquer pessoa';
  const ops: Record<string, string> = {
    eq: '=',
    neq: '≠',
    gte: '≥',
    gt: '>',
    lte: '≤',
    lt: '<',
    in: 'em',
    nin: 'fora de',
    between: 'entre',
    exists: 'informado',
  };
  return conditions
    .map((c) => {
      const label = facts.find((f) => f.key === c.fact)?.label ?? c.fact;
      const value = Array.isArray(c.value)
        ? c.op === 'between'
          ? c.value.join(' e ')
          : c.value.join(', ')
        : c.value === undefined
          ? ''
          : String(c.value);
      return `${label} ${ops[c.op] ?? c.op} ${value}`.trim();
    })
    .join(' e ');
}

function useSaver(eventId: string) {
  const me = useOrg();
  const invalidate = useInvalidateStructure(me.organization.slug, eventId);
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setFailure(null);
    setSaved(false);
    try {
      await fn();
      setSaved(true);
    } catch (error) {
      setFailure(problemMessage(error));
    } finally {
      await invalidate();
    }
  };
  return { failure, saved, run };
}

function WhoTab({
  eventId,
  division,
  facts,
}: {
  eventId: string;
  division: DivisionResponse;
  facts: FactList;
}) {
  const me = useOrg();
  const client = useApi();
  const canEdit = useCan('events.update');
  const v = division.currentVersion;
  const [rule, setRule] = useState<AnyRule | null>(v.eligibility as AnyRule | null);
  const [ageReference, setAgeReference] = useState(v.ageReference);
  const [ageReferenceDate, setAgeReferenceDate] = useState(v.ageReferenceDate ?? '');
  const saver = useSaver(eventId);
  const save = () =>
    saver.run(() =>
      call(
        client.PATCH('/api/v1/orgs/{orgSlug}/events/{eventId}/divisions/{divisionId}', {
          params: { path: { orgSlug: me.organization.slug, eventId, divisionId: division.id } },
          body: {
            eligibility: rule,
            ageReference,
            ...(ageReference === 'FIXED_DATE' && { ageReferenceDate }),
          },
          headers: ifMatch(division),
        }),
      ),
    );
  return (
    <div role="tabpanel" aria-label="Quem pode">
      <div className="field">
        <label htmlFor="age-ref">Como contar a idade</label>
        <select
          id="age-ref"
          value={ageReference}
          onChange={(e) => setAgeReference(e.target.value as typeof ageReference)}
        >
          {Object.entries(AGE_REFERENCE_LABELS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </div>
      {ageReference === 'FIXED_DATE' && (
        <div className="field">
          <label htmlFor="age-ref-date">Data de referência</label>
          <input
            id="age-ref-date"
            type="date"
            value={ageReferenceDate}
            onChange={(e) => setAgeReferenceDate(e.target.value)}
          />
        </div>
      )}
      <RuleBuilder
        label="Quem pode se inscrever nesta divisão"
        value={rule}
        onChange={setRule}
        facts={facts}
      />
      <p className="hint">
        Versão {v.version} da regra. Se já houver inscrições, salvar cria a versão seguinte; quem já se
        inscreveu fica na sua.
      </p>
      {canEdit && (
        <button type="button" onClick={() => void save()}>
          Salvar regra
        </button>
      )}
      <FormAlert message={saver.failure} />
      {saver.saved && <p role="status">Regra salva.</p>}
    </div>
  );
}

function CategoryRow({
  eventId,
  division,
  category,
  facts,
}: {
  eventId: string;
  division: DivisionResponse;
  category: CategoryResponse;
  facts: FactList;
}) {
  const me = useOrg();
  const client = useApi();
  const canEdit = useCan('events.update');
  const [editing, setEditing] = useState(false);
  const [rule, setRule] = useState<AnyRule | null>(category.currentVersion.eligibility as AnyRule | null);
  const saver = useSaver(eventId);
  const path = { orgSlug: me.organization.slug, eventId, divisionId: division.id, categoryId: category.id };
  return (
    <li>
      <strong>{category.name}</strong>{' '}
      <span className="hint">{summary(category.currentVersion.eligibility, facts)}</span>
      {category.currentVersion.version > 1 && (
        <span className="badge">v{category.currentVersion.version}</span>
      )}
      {canEdit && !editing && (
        <>
          {' '}
          <button type="button" className="link" onClick={() => setEditing(true)}>
            Editar
          </button>{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              if (window.confirm(`Remover a categoria ${category.name}?`)) {
                void saver.run(() =>
                  callEmpty(
                    client.DELETE(
                      '/api/v1/orgs/{orgSlug}/events/{eventId}/divisions/{divisionId}/categories/{categoryId}',
                      {
                        params: { path },
                        headers: ifMatch(category),
                      },
                    ),
                  ),
                );
              }
            }}
          >
            Remover
          </button>
        </>
      )}
      {editing && (
        <div className="card">
          <RuleBuilder
            label={`Quem entra em ${category.name}`}
            value={rule}
            onChange={setRule}
            facts={facts}
          />
          <div className="actions">
            <button
              type="button"
              onClick={() =>
                void saver.run(async () => {
                  await call(
                    client.PATCH(
                      '/api/v1/orgs/{orgSlug}/events/{eventId}/divisions/{divisionId}/categories/{categoryId}',
                      {
                        params: { path },
                        body: { eligibility: rule },
                        headers: ifMatch(category),
                      },
                    ),
                  );
                  setEditing(false);
                })
              }
            >
              Salvar categoria
            </button>
            <button type="button" className="secondary" onClick={() => setEditing(false)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
      <FormAlert message={saver.failure} />
    </li>
  );
}

function AgeBandsGenerator({
  eventId,
  division,
  sexes,
}: {
  eventId: string;
  division: DivisionResponse;
  sexes: string[];
}) {
  const me = useOrg();
  const client = useApi();
  const [group, setGroup] = useState('faixa');
  const [from, setFrom] = useState(20);
  const [to, setTo] = useState(79);
  const [step, setStep] = useState(5);
  const [openEnded, setOpenEnded] = useState(true);
  const [preview, setPreview] = useState<string[] | null>(null);
  const saver = useSaver(eventId);
  const body = (commit: boolean) => ({
    generator: {
      type: 'ageBands' as const,
      group,
      from,
      to,
      step,
      sexes,
      ...(openEnded && { openEndedFrom: to + 1 }),
    },
    commit,
  });
  const send = (commit: boolean) =>
    saver.run(async () => {
      const res = (await call(
        client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/divisions/{divisionId}/categories/generate', {
          params: { path: { orgSlug: me.organization.slug, eventId, divisionId: division.id } },
          body: body(commit),
        }),
      )) as { categories: { name: string }[] };
      setPreview(commit ? null : res.categories.map((c) => c.name));
    });
  const num = (set: (n: number) => void) => (e: { target: { value: string } }) => set(Number(e.target.value));
  return (
    <fieldset>
      <legend>Gerar faixas etárias</legend>
      <div className="inline-fields">
        <label>
          Grupo <input value={group} onChange={(e) => setGroup(e.target.value)} />
        </label>
        <label>
          De <input type="number" value={from} onChange={num(setFrom)} />
        </label>
        <label>
          Até <input type="number" value={to} onChange={num(setTo)} />
        </label>
        <label>
          De quantos em quantos anos <input type="number" value={step} onChange={num(setStep)} />
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={openEnded} onChange={(e) => setOpenEnded(e.target.checked)} /> Faixa
          aberta a partir de {to + 1}
        </label>
      </div>
      <div className="actions">
        <button type="button" className="secondary" onClick={() => void send(false)}>
          Ver prévia
        </button>
        {preview && (
          <button type="button" onClick={() => void send(true)}>
            Criar {preview.length} categorias
          </button>
        )}
      </div>
      {preview && <p aria-label="Prévia">{preview.join(' · ')}</p>}
      <FormAlert message={saver.failure} />
    </fieldset>
  );
}

function CategoriesTab({
  eventId,
  division,
  facts,
  sexes,
}: {
  eventId: string;
  division: DivisionResponse;
  facts: FactList;
  sexes: string[];
}) {
  const me = useOrg();
  const client = useApi();
  const canEdit = useCan('events.update');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'ENTRY' | 'CLASSIFICATION'>('CLASSIFICATION');
  const [group, setGroup] = useState('geral');
  const [rule, setRule] = useState<AnyRule | null>(null);
  const saver = useSaver(eventId);
  const groups = new Map<string, CategoryResponse[]>();
  for (const c of division.categories) {
    const key = c.kind === 'ENTRY' ? 'Categorias de inscrição' : `Classificação: ${c.group}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const add = () =>
    saver.run(async () => {
      await call(
        client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/divisions/{divisionId}/categories', {
          params: { path: { orgSlug: me.organization.slug, eventId, divisionId: division.id } },
          body: { name, kind, ...(kind === 'CLASSIFICATION' && { group }), eligibility: rule },
        }),
      );
      setName('');
      setRule(null);
    });
  return (
    <div role="tabpanel" aria-label="Categorias">
      <p className="hint">
        Categorias de inscrição a pessoa escolhe (ex.: peso). Em cada grupo de classificação ela cai em
        exatamente uma (ex.: geral e faixa etária).
      </p>
      {[...groups.entries()].map(([title, cats]) => (
        <section key={title}>
          <h3>{title}</h3>
          <ul>
            {cats.map((c) => (
              <CategoryRow key={c.id} eventId={eventId} division={division} category={c} facts={facts} />
            ))}
          </ul>
        </section>
      ))}
      {canEdit && (
        <>
          <fieldset>
            <legend>Nova categoria</legend>
            <div className="inline-fields">
              <label>
                Nome <input value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                Tipo{' '}
                <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                  <option value="CLASSIFICATION">Classificação</option>
                  <option value="ENTRY">Inscrição (escolhida)</option>
                </select>
              </label>
              {kind === 'CLASSIFICATION' && (
                <label>
                  Grupo <input value={group} onChange={(e) => setGroup(e.target.value)} />
                </label>
              )}
            </div>
            <RuleBuilder label="Quem entra nesta categoria" value={rule} onChange={setRule} facts={facts} />
            <button type="button" disabled={!name.trim()} onClick={() => void add()}>
              Adicionar categoria
            </button>
            <FormAlert message={saver.failure} />
          </fieldset>
          <AgeBandsGenerator eventId={eventId} division={division} sexes={sexes} />
        </>
      )}
    </div>
  );
}

function CapacityTab({
  eventId,
  division,
  timezone,
}: {
  eventId: string;
  division: DivisionResponse;
  timezone: string;
}) {
  const me = useOrg();
  const client = useApi();
  const canEdit = useCan('events.update');
  const [capacity, setCapacity] = useState(division.capacity ? String(division.capacity) : '');
  const saver = useSaver(eventId);
  const save = () =>
    saver.run(() =>
      call(
        client.PATCH('/api/v1/orgs/{orgSlug}/events/{eventId}/divisions/{divisionId}', {
          params: { path: { orgSlug: me.organization.slug, eventId, divisionId: division.id } },
          body: { capacity: capacity ? Number(capacity) : null },
          headers: ifMatch(division),
        }),
      ),
    );
  return (
    <div role="tabpanel" aria-label="Vagas e preço">
      <div className="field">
        <label htmlFor="div-capacity">Vagas da divisão</label>
        <input
          id="div-capacity"
          type="number"
          min={1}
          value={capacity}
          onChange={(e) => setCapacity(e.target.value)}
        />
        <p className="hint">Em branco: sem limite próprio (vale o limite do evento).</p>
      </div>
      {canEdit && (
        <button type="button" onClick={() => void save()}>
          Salvar vagas
        </button>
      )}
      <FormAlert message={saver.failure} />
      {saver.saved && <p role="status">Vagas salvas.</p>}
      <BatchesPanel eventId={eventId} divisionId={division.id} timezone={timezone} />
    </div>
  );
}

export function DivisionEditorPage() {
  const me = useOrg();
  const { eventId = '', divisionId = '' } = useParams();
  const slug = me.organization.slug;
  const event = useEvent(slug, eventId);
  const divisions = useDivisions(slug, eventId);
  const fields = useFormFields(slug, eventId);
  const [tab, setTab] = useState<Tab>('who');

  if (event.isPending || divisions.isPending || fields.isPending) return <p role="status">Carregando…</p>;
  const error = event.error ?? divisions.error ?? fields.error;
  if (error) return <p role="alert">{problemMessage(error)}</p>;
  const division = divisions.data!.find((d) => d.id === divisionId);
  if (!division) return <p role="alert">Divisão não encontrada.</p>;
  const facts = factOptions(fields.data!, event.data!.sportSexValues);

  return (
    <>
      <p>
        <Link to={`/o/${slug}/eventos/${eventId}`}>← {event.data!.name}</Link>
      </p>
      <h1>{division.name}</h1>
      <div role="tablist" aria-label="Editor da divisão" className="tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? '' : 'secondary'}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'who' && <WhoTab eventId={eventId} division={division} facts={facts} />}
      {tab === 'categories' && (
        <CategoriesTab
          eventId={eventId}
          division={division}
          facts={facts}
          sexes={event.data!.sportSexValues}
        />
      )}
      {tab === 'capacity' && (
        <CapacityTab eventId={eventId} division={division} timezone={event.data!.timezone} />
      )}
      <StructureCheckPanel eventId={eventId} />
    </>
  );
}
