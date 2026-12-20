import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { EventResponse } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { Field, FormAlert } from '../lib/fields.js';
import { ApiProblem, call, problemMessage } from '../lib/problem.js';
import { useCan, useOrg } from '../org/org-context.js';
import { eventKeys, useCatalog, useEvents } from './use-events.js';
import { formatInZone, slugify, zonedToIso } from './zoned-time.js';

export const STATUS_LABELS: Record<EventResponse['status'], string> = {
  DRAFT: 'Rascunho',
  PUBLISHED: 'Publicado',
  IN_PROGRESS: 'Em andamento',
  COMPLETED: 'Encerrado',
  CANCELLED: 'Cancelado',
  ARCHIVED: 'Arquivado',
};

export function EventsPage() {
  const me = useOrg();
  const canCreate = useCan('events.create');
  const events = useEvents(me.organization.slug);
  if (events.isPending) return <p role="status">Carregando…</p>;
  if (events.isError) return <p role="alert">{problemMessage(events.error)}</p>;
  return (
    <>
      <header className="page-header">
        <h1>Eventos</h1>
        {canCreate && (
          <Link className="button" to={`/o/${me.organization.slug}/eventos/novo`}>
            Novo evento
          </Link>
        )}
      </header>
      {events.data.length === 0 ? (
        <p className="hint">Nenhum evento ainda.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Evento</th>
              <th>Modalidade</th>
              <th>Data</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {events.data.map((e) => (
              <tr key={e.id}>
                <td>
                  <Link to={`/o/${me.organization.slug}/eventos/${e.id}`}>{e.name}</Link>
                </td>
                <td>{e.sport.name}</td>
                <td>{formatInZone(e.startsAt, e.timezone)}</td>
                <td>{STATUS_LABELS[e.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

interface CreateForm {
  sportSlug: string;
  templateKey: string;
  name: string;
  slug: string;
  timezone: string;
  startsAt: string;
  registrationOpensAt: string;
  registrationClosesAt: string;
  venueName: string;
  venueCity: string;
  venueState: string;
}

const TIMEZONES = [
  'America/Sao_Paulo',
  'America/Bahia',
  'America/Fortaleza',
  'America/Recife',
  'America/Belem',
  'America/Manaus',
  'America/Cuiaba',
  'America/Campo_Grande',
  'America/Porto_Velho',
  'America/Boa_Vista',
  'America/Rio_Branco',
  'America/Noronha',
];

const FIELD_PATHS: Record<string, keyof CreateForm> = {
  slug: 'slug',
  name: 'name',
  templateKey: 'templateKey',
  sportSlug: 'sportSlug',
  startsAt: 'startsAt',
  registrationOpensAt: 'registrationOpensAt',
  registrationClosesAt: 'registrationClosesAt',
  'venue.name': 'venueName',
  'venue.city': 'venueCity',
  'venue.state': 'venueState',
};

/** Criar evento, de preferência a partir de um modelo (S3-09): a estrutura vem pronta e verificada. */
export function CreateEventPage() {
  const me = useOrg();
  const client = useApi();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const catalog = useCatalog();
  const [failure, setFailure] = useState<string | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const form = useForm<CreateForm>({
    defaultValues: {
      sportSlug: 'road-running',
      templateKey: 'corrida-5k-10k',
      timezone: 'America/Sao_Paulo',
      name: '',
      slug: '',
      startsAt: '',
      registrationOpensAt: '',
      registrationClosesAt: '',
      venueName: '',
      venueCity: '',
      venueState: '',
    },
  });
  const { errors, isSubmitting } = form.formState;
  const sportSlug = form.watch('sportSlug');
  const templates = catalog.data?.find((s) => s.slug === sportSlug)?.templates ?? [];

  const required = { required: 'Obrigatório' };
  const nameField = form.register('name', {
    ...required,
    onChange: (e: { target: { value: string } }) => {
      if (!slugTouched) form.setValue('slug', slugify(e.target.value));
    },
  });

  const submit = form.handleSubmit(async (v) => {
    setFailure(null);
    const tz = v.timezone;
    try {
      const event = (await call(
        client.POST('/api/v1/orgs/{orgSlug}/events', {
          params: { path: { orgSlug: me.organization.slug } },
          body: {
            name: v.name,
            slug: v.slug,
            sportSlug: v.sportSlug,
            ...(v.templateKey && { templateKey: v.templateKey }),
            timezone: tz,
            startsAt: zonedToIso(v.startsAt, tz),
            registrationOpensAt: zonedToIso(v.registrationOpensAt, tz),
            registrationClosesAt: zonedToIso(v.registrationClosesAt, tz),
            venue: { name: v.venueName, city: v.venueCity, state: v.venueState.toUpperCase(), country: 'BR' },
            sportSexValues: ['M', 'F'],
          },
        }),
      )) as EventResponse;
      await queryClient.invalidateQueries({ queryKey: eventKeys.list(me.organization.slug) });
      await navigate(`/o/${me.organization.slug}/eventos/${event.id}`);
    } catch (error) {
      let applied = false;
      if (error instanceof ApiProblem) {
        for (const e of error.errors) {
          const field = FIELD_PATHS[e.path];
          if (field) {
            form.setError(field, { type: 'server', message: e.message });
            applied = true;
          }
        }
      }
      if (!applied) setFailure(problemMessage(error));
    }
  });

  return (
    <form onSubmit={submit} noValidate className="card" aria-labelledby="new-event-title">
      <h1 id="new-event-title">Novo evento</h1>
      <FormAlert message={failure} />
      <div className="field">
        <label htmlFor="ev-sport">Modalidade</label>
        <select
          id="ev-sport"
          {...form.register('sportSlug', {
            onChange: (e: { target: { value: string } }) => {
              const first = catalog.data?.find((s) => s.slug === e.target.value)?.templates[0];
              form.setValue('templateKey', first?.key ?? '');
            },
          })}
        >
          {(catalog.data ?? []).map((s) => (
            <option key={s.slug} value={s.slug}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <fieldset>
        <legend>Modelo de estrutura</legend>
        {templates.map((t) => (
          <label key={t.key} className="checkbox">
            <input type="radio" value={t.key} {...form.register('templateKey')} /> <strong>{t.name}</strong>
            <span className="hint">
              {' '}
              {t.description} ({t.divisions.map((d) => `${d.name}: ${d.categories} categorias`).join('; ')})
            </span>
          </label>
        ))}
        <label className="checkbox">
          <input type="radio" value="" {...form.register('templateKey')} /> Começar do zero
        </label>
      </fieldset>
      <Field id="ev-name" label="Nome do evento" registration={nameField} error={errors.name} />
      <Field
        id="ev-slug"
        label="Endereço da página"
        hint="Letras minúsculas, números e hífens. Aparece no link de inscrição."
        registration={form.register('slug', { ...required, onChange: () => setSlugTouched(true) })}
        error={errors.slug}
      />
      <div className="field">
        <label htmlFor="ev-tz">Fuso horário do evento</label>
        <select id="ev-tz" {...form.register('timezone')}>
          {TIMEZONES.map((tz) => (
            <option key={tz} value={tz}>
              {tz.replace('America/', '').replace('_', ' ')}
            </option>
          ))}
        </select>
      </div>
      <Field
        id="ev-starts"
        type="datetime-local"
        label="Largada"
        hint="Horário no fuso do evento."
        registration={form.register('startsAt', required)}
        error={errors.startsAt}
      />
      <Field
        id="ev-opens"
        type="datetime-local"
        label="Abertura das inscrições"
        registration={form.register('registrationOpensAt', required)}
        error={errors.registrationOpensAt}
      />
      <Field
        id="ev-closes"
        type="datetime-local"
        label="Encerramento das inscrições"
        registration={form.register('registrationClosesAt', required)}
        error={errors.registrationClosesAt}
      />
      <Field
        id="ev-venue"
        label="Local"
        registration={form.register('venueName', required)}
        error={errors.venueName}
      />
      <Field
        id="ev-city"
        label="Cidade"
        registration={form.register('venueCity', required)}
        error={errors.venueCity}
      />
      <Field
        id="ev-state"
        label="UF"
        maxLength={2}
        registration={form.register('venueState', required)}
        error={errors.venueState}
      />
      <div className="actions">
        <button type="submit" disabled={isSubmitting}>
          Criar evento
        </button>
        <Link to={`/o/${me.organization.slug}/eventos`}>Cancelar</Link>
      </div>
    </form>
  );
}
