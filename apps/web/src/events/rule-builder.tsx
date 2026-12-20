import { useId, useState } from 'react';
import type { FormFieldResponse } from '@crm/validation';

/**
 * Editor de regra "quem pode" (SPORTS-ENGINE §5): uma lista de condições que valem todas juntas. Regras mais ricas
 * (ou, não, equipes) aparecem e são editadas como JSON; o servidor valida de qualquer forma.
 */

type Scalar = string | number | boolean;
export interface Leaf {
  fact: string;
  op: string;
  value?: Scalar | Scalar[];
}
export type AnyRule =
  Leaf | { all: unknown[] } | { any: unknown[] } | { not: unknown } | Record<string, unknown>;

type Kind = 'number' | 'enum' | 'boolean' | 'text';
interface FactOption {
  key: string;
  label: string;
  kind: Kind;
  options?: string[];
}

const OPS: Record<Kind, { op: string; label: string }[]> = {
  number: [
    { op: 'gte', label: 'pelo menos' },
    { op: 'lte', label: 'no máximo' },
    { op: 'gt', label: 'maior que' },
    { op: 'lt', label: 'menor que' },
    { op: 'between', label: 'entre' },
    { op: 'eq', label: 'igual a' },
  ],
  enum: [
    { op: 'eq', label: 'é' },
    { op: 'neq', label: 'não é' },
    { op: 'in', label: 'é um de' },
    { op: 'nin', label: 'não é nenhum de' },
  ],
  boolean: [{ op: 'eq', label: 'é' }],
  text: [
    { op: 'eq', label: 'é' },
    { op: 'neq', label: 'não é' },
    { op: 'exists', label: 'foi informado' },
  ],
};

export function factOptions(
  fields: readonly FormFieldResponse[],
  sportSexValues: readonly string[],
): FactOption[] {
  const base: FactOption[] = [
    { key: 'age', label: 'Idade', kind: 'number' },
    { key: 'sportSex', label: 'Sexo esportivo', kind: 'enum', options: [...sportSexValues] },
    { key: 'isPcd', label: 'Pessoa com deficiência', kind: 'boolean' },
    { key: 'nationality', label: 'Nacionalidade', kind: 'text' },
  ];
  const kinds: Partial<Record<FormFieldResponse['type'], Kind>> = {
    NUMBER: 'number',
    DECIMAL: 'number',
    SELECT: 'enum',
    BOOLEAN: 'boolean',
    TEXT: 'text',
  };
  for (const f of fields) {
    const kind = kinds[f.type];
    // Só campos marcados para regras, e nunca saúde (o servidor recusa de qualquer forma).
    if (!kind || !f.usableInRules || f.dataClass === 'HEALTH') continue;
    base.push({ key: `field.${f.key}`, label: f.label, kind, options: f.options ?? undefined });
  }
  return base;
}

const isLeaf = (r: unknown): r is Leaf =>
  typeof r === 'object' &&
  r !== null &&
  typeof (r as Leaf).fact === 'string' &&
  typeof (r as Leaf).op === 'string';

/** Regra → lista de condições, ou `null` se não cabe no editor simples. */
export function toConditions(rule: unknown): Leaf[] | null {
  if (rule === null || rule === undefined) return [];
  if (isLeaf(rule)) return [rule];
  if (typeof rule === 'object' && Array.isArray((rule as { all?: unknown }).all)) {
    const items = (rule as { all: unknown[] }).all;
    return items.every(isLeaf) ? items : null;
  }
  return null;
}

export function fromConditions(conditions: Leaf[]): AnyRule | null {
  if (conditions.length === 0) return null;
  if (conditions.length === 1) return conditions[0]!;
  return { all: conditions };
}

function defaultLeaf(fact: FactOption): Leaf {
  switch (fact.kind) {
    case 'number':
      return { fact: fact.key, op: 'gte', value: 18 };
    case 'enum':
      return { fact: fact.key, op: 'eq', value: fact.options?.[0] ?? '' };
    case 'boolean':
      return { fact: fact.key, op: 'eq', value: true };
    default:
      return { fact: fact.key, op: 'exists' };
  }
}

function ValueInput({
  leaf,
  fact,
  onChange,
  id,
}: {
  leaf: Leaf;
  fact: FactOption;
  onChange: (l: Leaf) => void;
  id: string;
}) {
  if (leaf.op === 'exists') return null;
  if (leaf.op === 'between') {
    const [a, b] = Array.isArray(leaf.value) ? leaf.value : [0, 0];
    return (
      <>
        <input
          aria-label="De"
          type="number"
          value={String(a)}
          onChange={(e) => onChange({ ...leaf, value: [Number(e.target.value), b as number] })}
        />
        <span> e </span>
        <input
          aria-label="Até"
          type="number"
          value={String(b)}
          onChange={(e) => onChange({ ...leaf, value: [a as number, Number(e.target.value)] })}
        />
      </>
    );
  }
  if (leaf.op === 'in' || leaf.op === 'nin') {
    const selected = new Set((Array.isArray(leaf.value) ? leaf.value : []).map(String));
    return (
      <span role="group" aria-label="Valores">
        {(fact.options ?? []).map((o) => (
          <label key={o} className="checkbox">
            <input
              type="checkbox"
              checked={selected.has(o)}
              onChange={(e) => {
                const next = new Set(selected);
                if (e.target.checked) next.add(o);
                else next.delete(o);
                onChange({ ...leaf, value: [...next] });
              }}
            />{' '}
            {o}
          </label>
        ))}
      </span>
    );
  }
  if (fact.kind === 'boolean') {
    return (
      <select
        id={id}
        aria-label="Valor"
        value={String(leaf.value)}
        onChange={(e) => onChange({ ...leaf, value: e.target.value === 'true' })}
      >
        <option value="true">sim</option>
        <option value="false">não</option>
      </select>
    );
  }
  if (fact.kind === 'enum') {
    return (
      <select
        id={id}
        aria-label="Valor"
        value={String(leaf.value ?? '')}
        onChange={(e) => onChange({ ...leaf, value: e.target.value })}
      >
        {(fact.options ?? []).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      id={id}
      aria-label="Valor"
      type={fact.kind === 'number' ? 'number' : 'text'}
      step="any"
      value={String(leaf.value ?? '')}
      onChange={(e) =>
        onChange({ ...leaf, value: fact.kind === 'number' ? Number(e.target.value) : e.target.value })
      }
    />
  );
}

interface RuleBuilderProps {
  value: unknown;
  onChange: (rule: AnyRule | null) => void;
  facts: FactOption[];
  label: string;
}

export function RuleBuilder({ value, onChange, facts, label }: RuleBuilderProps) {
  const id = useId();
  const conditions = toConditions(value);
  const [json, setJson] = useState(() => JSON.stringify(value ?? null, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);

  if (conditions === null) {
    return (
      <div className="field">
        <label htmlFor={`${id}-json`}>{label} (regra avançada, em JSON)</label>
        <textarea
          id={`${id}-json`}
          rows={8}
          value={json}
          onChange={(e) => {
            setJson(e.target.value);
            try {
              onChange(JSON.parse(e.target.value) as AnyRule | null);
              setJsonError(null);
            } catch {
              setJsonError('JSON inválido');
            }
          }}
        />
        {jsonError && <p className="field-error">{jsonError}</p>}
      </div>
    );
  }

  const update = (i: number, leaf: Leaf) =>
    onChange(fromConditions(conditions.map((c, j) => (j === i ? leaf : c))));
  return (
    <fieldset>
      <legend>{label}</legend>
      {conditions.length === 0 && <p className="hint">Sem condições: qualquer pessoa pode.</p>}
      <ol className="conditions">
        {conditions.map((c, i) => {
          const fact = facts.find((f) => f.key === c.fact) ?? {
            key: c.fact,
            label: c.fact,
            kind: 'text' as const,
          };
          const ops = OPS[fact.kind];
          return (
            <li key={i}>
              {i > 0 && <span className="hint">e </span>}
              <select
                aria-label={`Dado da condição ${i + 1}`}
                value={c.fact}
                onChange={(e) => update(i, defaultLeaf(facts.find((f) => f.key === e.target.value)!))}
              >
                {facts.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>{' '}
              <select
                aria-label={`Comparação da condição ${i + 1}`}
                value={c.op}
                onChange={(e) => {
                  const op = e.target.value;
                  const value =
                    op === 'between'
                      ? [0, 99]
                      : op === 'in' || op === 'nin'
                        ? []
                        : op === 'exists'
                          ? undefined
                          : defaultLeaf(fact).value;
                  update(i, { fact: c.fact, op, ...(value !== undefined && { value }) });
                }}
              >
                {ops.map((o) => (
                  <option key={o.op} value={o.op}>
                    {o.label}
                  </option>
                ))}
              </select>{' '}
              <ValueInput id={`${id}-${i}`} leaf={c} fact={fact} onChange={(l) => update(i, l)} />{' '}
              <button
                type="button"
                className="link"
                onClick={() => onChange(fromConditions(conditions.filter((_, j) => j !== i)))}
              >
                Remover
              </button>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        className="secondary"
        onClick={() => onChange(fromConditions([...conditions, defaultLeaf(facts[0]!)]))}
      >
        Adicionar condição
      </button>
    </fieldset>
  );
}
