import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { inviteMemberRequestSchema, type MemberResponse, type RoleResponse } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { Field, FormAlert } from '../lib/fields.js';
import { applyFieldErrors, call, callEmpty, problemMessage } from '../lib/problem.js';
import { orgKeys, useCan, useOrg } from './org-context.js';
import { grantableRoles, useRoles } from './use-roles.js';

type InviteInput = z.input<typeof inviteMemberRequestSchema>;
type InviteOutput = z.output<typeof inviteMemberRequestSchema>;

const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' });

function InviteForm({ roles, onDone }: { roles: RoleResponse[]; onDone: (email: string) => void }) {
  const me = useOrg();
  const client = useApi();
  const [failure, setFailure] = useState<string | null>(null);
  const options = grantableRoles(roles, me.permissions, me.role.key === 'owner');
  const form = useForm<InviteInput, unknown, InviteOutput>({
    resolver: zodResolver(inviteMemberRequestSchema),
    defaultValues: {
      email: '',
      roleId: options.find((r) => r.key === 'support')?.id ?? options[0]?.id ?? '',
    },
  });
  const submit = form.handleSubmit(async (body) => {
    setFailure(null);
    try {
      await call(
        client.POST('/api/v1/orgs/{orgSlug}/members/invitations', {
          params: { path: { orgSlug: me.organization.slug } },
          body,
        }),
      );
      form.reset({ email: '', roleId: body.roleId });
      onDone(body.email);
    } catch (error) {
      if (!applyFieldErrors(error, form.setError, ['email', 'roleId'])) setFailure(problemMessage(error));
    }
  });
  const { errors, isSubmitting } = form.formState;
  return (
    <form onSubmit={submit} noValidate aria-labelledby="invite-title" className="card">
      <h2 id="invite-title">Convidar pessoa</h2>
      <FormAlert message={failure} />
      <Field
        id="invite-email"
        label="E-mail"
        type="email"
        registration={form.register('email')}
        error={errors.email}
      />
      <div className="field">
        <label htmlFor="invite-role">Papel</label>
        <select id="invite-role" {...form.register('roleId')} aria-invalid={!!errors.roleId}>
          {options.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <p className="hint">O convite vale por 7 dias e dá acesso a todos os eventos.</p>
      </div>
      <button type="submit" disabled={isSubmitting}>
        Enviar convite
      </button>
    </form>
  );
}

function MemberRow({ member, roles }: { member: MemberResponse; roles: RoleResponse[] }) {
  const me = useOrg();
  const client = useApi();
  const queryClient = useQueryClient();
  const canUpdate = useCan('members.update_role');
  const canRevoke = useCan('members.revoke');
  const [failure, setFailure] = useState<string | null>(null);
  const slug = me.organization.slug;
  const iAmOwner = me.role.key === 'owner';
  const isSelf = member.id === me.membershipId;
  const memberRole = roles.find((r) => r.id === member.role.id);
  // Mesmas regras da API (R2, R3, R4), só para não oferecer o que será recusado.
  const manageable =
    !isSelf &&
    !!memberRole &&
    (memberRole.locked ? iAmOwner : memberRole.permissions.every((p) => me.permissions.includes(p)));
  const options = grantableRoles(roles, me.permissions, iAmOwner);
  const refresh = () => queryClient.invalidateQueries({ queryKey: orgKeys.members(slug) });

  const changeRole = useMutation({
    mutationFn: (roleId: string) =>
      call(
        client.PATCH('/api/v1/orgs/{orgSlug}/members/{membershipId}', {
          params: { path: { orgSlug: slug, membershipId: member.id } },
          body: { roleId },
        }),
      ),
    onMutate: () => setFailure(null),
    onSuccess: refresh,
    onError: (error) => setFailure(problemMessage(error)),
  });
  const revoke = useMutation({
    mutationFn: () =>
      callEmpty(
        client.DELETE('/api/v1/orgs/{orgSlug}/members/{membershipId}', {
          params: { path: { orgSlug: slug, membershipId: member.id } },
        }),
      ),
    onMutate: () => setFailure(null),
    onSuccess: refresh,
    onError: (error) => setFailure(problemMessage(error)),
  });

  const name = member.user?.fullName ?? member.email;
  const invited = member.status === 'INVITED';
  return (
    <tr>
      <td>
        {name}
        {isSelf && ' (você)'}
        {member.user && <div className="hint">{member.email}</div>}
      </td>
      <td>
        {canUpdate && manageable && !invited ? (
          <>
            <label htmlFor={`role-${member.id}`} className="visually-hidden">
              Papel de {name}
            </label>
            <select
              id={`role-${member.id}`}
              value={member.role.id}
              disabled={changeRole.isPending}
              onChange={(e) => changeRole.mutate(e.target.value)}
            >
              {options.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </>
        ) : (
          member.role.name
        )}
      </td>
      <td>{member.allEvents ? 'Todos os eventos' : `${member.eventIds.length} evento(s)`}</td>
      <td>
        {invited ? (
          <span className="badge warn">
            Convite até {member.inviteExpiresAt ? dateFormat.format(new Date(member.inviteExpiresAt)) : '—'}
          </span>
        ) : (
          <span className="badge ok">Ativo</span>
        )}
      </td>
      <td>
        {canRevoke && manageable && (
          <button
            type="button"
            className="danger"
            disabled={revoke.isPending}
            onClick={() => {
              const question = invited ? `Cancelar o convite de ${name}?` : `Remover ${name} da organização?`;
              if (window.confirm(question)) revoke.mutate();
            }}
          >
            {invited ? 'Cancelar convite' : 'Remover'}
          </button>
        )}
        {failure && <p role="alert">{failure}</p>}
      </td>
    </tr>
  );
}

export function TeamPage() {
  const me = useOrg();
  const client = useApi();
  const queryClient = useQueryClient();
  const canInvite = useCan('members.invite');
  const [sent, setSent] = useState<string | null>(null);
  const slug = me.organization.slug;
  const members = useQuery({
    queryKey: orgKeys.members(slug),
    queryFn: () =>
      call(client.GET('/api/v1/orgs/{orgSlug}/members', { params: { path: { orgSlug: slug } } })) as Promise<
        MemberResponse[]
      >,
  });
  const roles = useRoles(slug);

  if (members.isPending || roles.isPending) return <p role="status">Carregando…</p>;
  if (members.isError || roles.isError)
    return <p role="alert">{problemMessage(members.error ?? roles.error)}</p>;
  return (
    <>
      <h1>Equipe</h1>
      {sent && (
        <p role="status" className="banner">
          Convite enviado para <strong>{sent}</strong>.
        </p>
      )}
      {canInvite && (
        <InviteForm
          roles={roles.data}
          onDone={(email) => {
            setSent(email);
            void queryClient.invalidateQueries({ queryKey: orgKeys.members(slug) });
          }}
        />
      )}
      <table className="table">
        <caption className="visually-hidden">Membros e convites</caption>
        <thead>
          <tr>
            <th scope="col">Pessoa</th>
            <th scope="col">Papel</th>
            <th scope="col">Acesso</th>
            <th scope="col">Situação</th>
            <th scope="col">
              <span className="visually-hidden">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {members.data.map((m) => (
            <MemberRow key={m.id} member={m} roles={roles.data} />
          ))}
        </tbody>
      </table>
    </>
  );
}
