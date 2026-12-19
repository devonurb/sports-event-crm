import { useQuery } from '@tanstack/react-query';
import type { RoleResponse } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { call } from '../lib/problem.js';
import { orgKeys } from './org-context.js';

export function useRoles(slug: string) {
  const client = useApi();
  return useQuery({
    queryKey: orgKeys.roles(slug),
    queryFn: () =>
      call(client.GET('/api/v1/orgs/{orgSlug}/roles', { params: { path: { orgSlug: slug } } })) as Promise<
        RoleResponse[]
      >,
  });
}

/** Papéis que quem age pode conceder (RBAC R2, R3). Só para a interface: a API confere de novo. */
export function grantableRoles(roles: RoleResponse[], myPermissions: readonly string[], iAmOwner: boolean) {
  const mine = new Set(myPermissions);
  return roles.filter((r) => (r.locked ? iAmOwner : r.permissions.every((p) => mine.has(p))));
}
