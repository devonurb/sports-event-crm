import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { DivisionResponse, FormFieldResponse } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { Field, FormAlert } from '../lib/fields.js';
import { ApiProblem, call, callEmpty, problemMessage } from '../lib/problem.js';
import { useCan, useOrg } from '../org/org-context.js';
import { ifMatch, useInvalidateStructure } from './use-events.js';

const TYPE_LABELS: Record<FormFieldResponse['type'], string> = {
  TEXT: 'Texto',
  NUMBER: 'Número inteiro',
  DECIMAL: 'Número decimal',
  DATE: 'Data',
  SELECT: 'Lista (uma opção)',
  MULTI_SELECT: 'Lista (várias opções)',
  BOOLEAN: 'Sim ou não',
  FILE: 'Arquivo',
};

const CLASS_LABELS: Record<FormFieldResponse['dataClass'], string> = {
  COMMON: 'Comum',
  SENSITIVE: 'Sensível',
  HEALTH: 'Saúde',
};

interface FieldForm {
  key: string;
  label: string;
  type: FormFieldResponse['type'];
  dataClass: FormFieldResponse['dataClass'];
  purpose: string;
  required: boolean;
  usableInRules: boolean;
  options: string;
  divisionId: string;
}

const RULE_TYPES = new Set(['TEXT', 'NUMBER', 'DECIMAL', 'SELECT', 'BOOLEAN']);

/** Campos personalizados (S3-06): cada um diz a classe do dado e para que serve (LGPD). */
export function FormFieldsSection({
  eventId,
  fields,
  divisions,
}: {
  eventId: string;
  fields: FormFieldResponse[];
  divisions: DivisionResponse[];
}) {
  const me = useOrg();
  const client = useApi();
  const canEdit = useCan('events.update');
  const invalidate = useInvalidateStructure(me.organization.slug, eventId);
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<FieldForm>({
    defaultValues: {
      key: '',
      label: '',
      type: 'TEXT',
      dataClass: 'COMMON',
      purpose: '',
      required: false,
      usableInRules: false,
      options: '',
      divisionId: '',
    },
  });
  const type = form.watch('type');
  const dataClass = form.watch('dataClass');
  const { errors, isSubmitting } = form.formState;
  const rulesAllowed = RULE_TYPES.has(type) && dataClass !== 'HEALTH';
  const path = { orgSlug: me.organization.slug, eventId };

  const submit = form.handleSubmit(async (v) => {
    setFailure(null);
    const options = v.options
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
    try {
      await call(
        client.POST('/api/v1/orgs/{orgSlug}/events/{eventId}/form-fields', {
          params: { path },
          body: {
            key: v.key,
            label: v.label,
            type: v.type,
            dataClass: v.dataClass,
            purpose: v.purpose,
            required: v.required,
            usableInRules: rulesAllowed && v.usableInRules,
            ...(options.length > 0 && { options }),
            ...(v.divisionId && { divisionId: v.divisionId }),
          },
        }),
      );
      form.reset();
      setAdding(false);
      await invalidate();
    } catch (error) {
      let applied = false;
      if (error instanceof ApiProblem) {
        for (const e of error.errors) {
          if (['key', 'label', 'purpose', 'options', 'usableInRules'].includes(e.path)) {
            form.setError(e.path as keyof FieldForm, { type: 'server', message: e.message });
            applied = true;
          }
        }
      }
      if (!applied) setFailure(problemMessage(error));
    }
  });

  const archive = async (f: FormFieldResponse) => {
    setFailure(null);
    if (!window.confirm(`Remover o campo ${f.label}?`)) return;
    try {
      await callEmpty(
        client.DELETE('/api/v1/orgs/{orgSlug}/events/{eventId}/form-fields/{fieldId}', {
          params: { path: { ...path, fieldId: f.id } },
          headers: ifMatch(f),
        }),
      );
      await invalidate();
    } catch (error) {
      setFailure(problemMessage(error));
    }
  };

  return (
    <section className="card" aria-labelledby="fields-title">
      <h2 id="fields-title">Campos do formulário</h2>
      <FormAlert message={failure} />
      {fields.length === 0 ? (
        <p className="hint">Nenhum campo personalizado.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Campo</th>
              <th>Tipo</th>
              <th>Classe</th>
              <th>Finalidade</th>
              <th>Em regras</th>
              {canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f.id}>
                <td>
                  {f.label} <span className="hint">({f.key})</span>
                </td>
                <td>{TYPE_LABELS[f.type]}</td>
                <td>
                  <span className={`badge ${f.dataClass === 'COMMON' ? '' : 'warn'}`}>
                    {CLASS_LABELS[f.dataClass]}
                  </span>
                </td>
                <td>{f.purpose}</td>
                <td>{f.usableInRules ? 'sim' : 'não'}</td>
                {canEdit && (
                  <td>
                    <button type="button" className="link" onClick={() => void archive(f)}>
                      Remover
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {canEdit && !adding && (
        <button type="button" className="secondary" onClick={() => setAdding(true)}>
          Novo campo
        </button>
      )}
      {adding && (
        <form onSubmit={submit} noValidate aria-label="Novo campo">
          <Field
            id="ff-label"
            label="Rótulo"
            registration={form.register('label', { required: 'Obrigatório' })}
            error={errors.label}
          />
          <Field
            id="ff-key"
            label="Chave"
            hint="Usada nas regras e exportações. Ex.: weightKg. Não muda depois."
            registration={form.register('key', { required: 'Obrigatório' })}
            error={errors.key}
          />
          <div className="field">
            <label htmlFor="ff-type">Tipo</label>
            <select id="ff-type" {...form.register('type')}>
              {Object.entries(TYPE_LABELS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          {(type === 'SELECT' || type === 'MULTI_SELECT') && (
            <Field
              id="ff-options"
              label="Opções (separadas por vírgula)"
              registration={form.register('options', { required: 'Informe as opções' })}
              error={errors.options}
            />
          )}
          <div className="field">
            <label htmlFor="ff-class">Classe do dado</label>
            <select id="ff-class" {...form.register('dataClass')}>
              <option value="COMMON">Comum</option>
              <option value="SENSITIVE">Sensível</option>
              <option value="HEALTH">Saúde (acesso restrito, nunca em regras)</option>
            </select>
          </div>
          <Field
            id="ff-purpose"
            label="Finalidade (mostrada ao participante)"
            registration={form.register('purpose', { required: 'Diga para que o dado será usado' })}
            error={errors.purpose}
          />
          <div className="field">
            <label htmlFor="ff-division">Vale para</label>
            <select id="ff-division" {...form.register('divisionId')}>
              <option value="">Todo o evento</option>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <label className="checkbox">
            <input type="checkbox" {...form.register('required')} /> Obrigatório
          </label>
          <label className="checkbox">
            <input type="checkbox" disabled={!rulesAllowed} {...form.register('usableInRules')} /> Pode ser
            usado em regras de elegibilidade
          </label>
          {errors.usableInRules && <p className="field-error">{errors.usableInRules.message}</p>}
          <div className="actions">
            <button type="submit" disabled={isSubmitting}>
              Salvar campo
            </button>
            <button type="button" className="secondary" onClick={() => setAdding(false)}>
              Cancelar
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
