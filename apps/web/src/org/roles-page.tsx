import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { PERMISSION_GROUP_LABELS, PERMISSIONS, type PermissionKey } from '@crm/shared-types';
import { createRoleRequestSchema, type RoleResponse } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { Field, FormAlert } from '../lib/fields.js';
import { applyFieldErrors, call, callEmpty, problemMessage } from '../lib/problem.js';
import { orgKeys, useCan, useOrg } from './org-context.js';
import { useRoles } from './use-roles.js';

type RoleInput = z.input<typeof createRoleRequestSchema>;
type RoleOutput = z.output<typeof createRoleRequestSchema>;

const GROUPS = Object.entries(PERMISSION_GROUP_LABELS).map(([group, label]) => ({
  group,
  label,
  permissions: PERMISSIONS.filter((p) => p.group === group),
}));

/** Versão do papel no cabeçalho If-Match: quem editou por último ganha só se viu a versão atual (412). */
const ifMatch = (role: RoleResponse) => ({ 'If-Match': `"${role.version}"` });

function RoleForm({ role, onClose }: { role: RoleResponse | null; onClose: () => void }) {
  const me = useOrg();
  const client = useApi();
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  const slug = me.organization.slug;
  const form = useForm<RoleInput, unknown, RoleOutput>({
    resolver: zodResolver(createRoleRequestSchema),
    defaultValues: {
      name: role?.name ?? '',
      description: role?.description ?? '',
      permissions: role?.permissions ?? [],
    },
  });
  const submit = form.handleSubmit(async (body) => {
    setFailure(null);
    try {
      if (role) {
        await call(
          client.PATCH('/api/v1/orgs/{orgSlug}/roles/{roleId}', {
            params: { path: { orgSlug: slug, roleId: role.id } },
            body,
            headers: ifMatch(role),
          }),
        );
      } else {
        await call(
          client.POST('/api/v1/orgs/{orgSlug}/roles', { params: { path: { orgSlug: slug } }, body }),
        );
      }
      await queryClient.invalidateQueries({ queryKey: orgKeys.all(slug) });
      onClose();
    } catch (error) {
      if (!applyFieldErrors(error, form.setError, ['name', 'description', 'permissions']))
        setFailure(problemMessage(error));
    }
  });
  const { errors, isSubmitting } = form.formState;
  const mine = new Set<string>(me.permissions);
  return (
    <form onSubmit={submit} noValidate className="card" aria-labelledby="role-form-title">
      <h2 id="role-form-title">{role ? `Editar ${role.name}` : 'Novo papel'}</h2>
      <FormAlert message={failure} />
      <Field id="role-name" label="Nome" registration={form.register('name')} error={errors.name} />
      <Field
        id="role-description"
        label="Descrição (opcional)"
        registration={form.register('description')}
        error={errors.description}
      />
      {GROUPS.map((g) => (
        <fieldset key={g.group} className="permissions">
          <legend>{g.label}</legend>
          {g.permissions.map((p) => (
            <label key={p.key} className="checkbox">
              <input
                type="checkbox"
                value={p.key}
                // Só concede o que tem (R3); o que não tem aparece desabilitado.
                disabled={!mine.has(p.key)}
                {...form.register('permissions')}
              />{' '}
              {p.description}
              {p.requiresMfa && <span className="badge warn">MFA</span>}
            </label>
          ))}
        </fieldset>
      ))}
      {errors.permissions && <p className="field-error">{errors.permissions.message}</p>}
      <div className="actions">
        <button type="submit" disabled={isSubmitting}>
          Salvar
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function RoleCard({ role, onEdit }: { role: RoleResponse; onEdit: () => void }) {
  const me = useOrg();
  const client = useApi();
  const queryClient = useQueryClient();
  const canManage = useCan('roles.manage');
  const [failure, setFailure] = useState<string | null>(null);
  const slug = me.organization.slug;
  const done = () => queryClient.invalidateQueries({ queryKey: orgKeys.all(slug) });
  const params = { path: { orgSlug: slug, roleId: role.id } };
  const reset = useMutation({
    mutationFn: () =>
      call(client.POST('/api/v1/orgs/{orgSlug}/roles/{roleId}/reset', { params, headers: ifMatch(role) })),
    onMutate: () => setFailure(null),
    onSuccess: done,
    onError: (e) => setFailure(problemMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () =>
      callEmpty(client.DELETE('/api/v1/orgs/{orgSlug}/roles/{roleId}', { params, headers: ifMatch(role) })),
    onMutate: () => setFailure(null),
    onSuccess: done,
    onError: (e) => setFailure(problemMessage(e)),
  });
  const granted = new Set<PermissionKey>(role.permissions);
  return (
    <article className="card" aria-labelledby={`role-${role.id}`}>
      <header className="page-header">
        <h2 id={`role-${role.id}`}>
          {role.name}
          {role.isSystem && <span className="badge">Padrão</span>}
        </h2>
        <span className="hint">
          {role.memberCount} membro{role.memberCount === 1 ? '' : 's'}
        </span>
      </header>
      {role.description && <p>{role.description}</p>}
      <details>
        <summary>{role.permissions.length} permissões</summary>
        <ul>
          {PERMISSIONS.filter((p) => granted.has(p.key)).map((p) => (
            <li key={p.key}>{p.description}</li>
          ))}
        </ul>
      </details>
      {canManage && !role.locked && (
        <div className="actions">
          <button type="button" className="secondary" onClick={onEdit}>
            Editar
          </button>
          {role.isSystem ? (
            <button
              type="button"
              className="secondary"
              disabled={reset.isPending}
              onClick={() => {
                if (window.confirm(`Restaurar as permissões padrão de ${role.name}?`)) reset.mutate();
              }}
            >
              Restaurar padrão
            </button>
          ) : (
            <button
              type="button"
              className="danger"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(`Excluir o papel ${role.name}?`)) remove.mutate();
              }}
            >
              Excluir
            </button>
          )}
        </div>
      )}
      {failure && <p role="alert">{failure}</p>}
    </article>
  );
}

export function RolesPage() {
  const me = useOrg();
  const canManage = useCan('roles.manage');
  const roles = useRoles(me.organization.slug);
  const [editing, setEditing] = useState<RoleResponse | 'new' | null>(null);

  if (roles.isPending) return <p role="status">Carregando…</p>;
  if (roles.isError) return <p role="alert">{problemMessage(roles.error)}</p>;
  return (
    <>
      <header className="page-header">
        <h1>Papéis e permissões</h1>
        {canManage && editing === null && (
          <button type="button" onClick={() => setEditing('new')}>
            Novo papel
          </button>
        )}
      </header>
      {editing !== null && (
        <RoleForm
          key={editing === 'new' ? 'new' : editing.id}
          role={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {roles.data.map((role) => (
        <RoleCard key={role.id} role={role} onEdit={() => setEditing(role)} />
      ))}
    </>
  );
}
