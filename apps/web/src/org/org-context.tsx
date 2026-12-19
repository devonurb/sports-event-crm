import { createContext, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PermissionKey } from '@crm/shared-types';
import type { OrganizationMeResponse } from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { call } from '../lib/problem.js';

export const orgKeys = {
  me: (slug: string) => ['org', slug, 'me'] as const,
  members: (slug: string) => ['org', slug, 'members'] as const,
  roles: (slug: string) => ['org', slug, 'roles'] as const,
  permissions: (slug: string) => ['org', slug, 'permissions'] as const,
  all: (slug: string) => ['org', slug] as const,
};

/** Quem sou nesta organização (`GET /orgs/{slug}/me`). A interface usa só para exibir; quem decide é a API. */
export function useOrgMe(slug: string) {
  const client = useApi();
  return useQuery({
    queryKey: orgKeys.me(slug),
    queryFn: () =>
      call(
        client.GET('/api/v1/orgs/{orgSlug}/me', { params: { path: { orgSlug: slug } } }),
      ) as Promise<OrganizationMeResponse>,
    retry: false,
    staleTime: 30_000,
  });
}

const OrgContext = createContext<OrganizationMeResponse | null>(null);

export function OrgProvider({ me, children }: { me: OrganizationMeResponse; children: ReactNode }) {
  return <OrgContext.Provider value={me}>{children}</OrgContext.Provider>;
}

export function useOrg(): OrganizationMeResponse {
  const me = useContext(OrgContext);
  if (!me) throw new Error('OrgProvider ausente');
  return me;
}

/**
 * A pessoa tem a permissão agora? Só esconde ou desabilita controles (RBAC §9.4): a API recusa de qualquer jeito.
 * Permissão do papel inativa por falta de MFA conta como ausente.
 */
export function useCan(permission: PermissionKey): boolean {
  return useOrg().permissions.includes(permission);
}
