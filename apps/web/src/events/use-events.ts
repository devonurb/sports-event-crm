import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  DivisionResponse,
  EventResponse,
  FormFieldResponse,
  SportCatalogResponse,
  StructureCheckResponse,
} from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { call } from '../lib/problem.js';

export const eventKeys = {
  catalog: ['catalog', 'sports'] as const,
  list: (slug: string) => ['org', slug, 'events'] as const,
  event: (slug: string, id: string) => ['org', slug, 'events', id] as const,
  divisions: (slug: string, id: string) => ['org', slug, 'events', id, 'divisions'] as const,
  fields: (slug: string, id: string) => ['org', slug, 'events', id, 'fields'] as const,
  check: (slug: string, id: string) => ['org', slug, 'events', id, 'check'] as const,
};

export const ifMatch = (resource: { version: number }) => ({ 'If-Match': `"${resource.version}"` });

export function useCatalog() {
  const client = useApi();
  return useQuery({
    queryKey: eventKeys.catalog,
    queryFn: () => call(client.GET('/api/v1/catalog/sports')) as Promise<SportCatalogResponse>,
    staleTime: Infinity,
  });
}

export function useEvents(slug: string) {
  const client = useApi();
  return useQuery({
    queryKey: eventKeys.list(slug),
    queryFn: () =>
      call(client.GET('/api/v1/orgs/{orgSlug}/events', { params: { path: { orgSlug: slug } } })) as Promise<
        EventResponse[]
      >,
  });
}

const eventPath = (slug: string, eventId: string) => ({ path: { orgSlug: slug, eventId } });

export function useEvent(slug: string, eventId: string) {
  const client = useApi();
  return useQuery({
    queryKey: eventKeys.event(slug, eventId),
    queryFn: () =>
      call(
        client.GET('/api/v1/orgs/{orgSlug}/events/{eventId}', { params: eventPath(slug, eventId) }),
      ) as Promise<EventResponse>,
  });
}

export function useDivisions(slug: string, eventId: string) {
  const client = useApi();
  return useQuery({
    queryKey: eventKeys.divisions(slug, eventId),
    queryFn: () =>
      call(
        client.GET('/api/v1/orgs/{orgSlug}/events/{eventId}/divisions', { params: eventPath(slug, eventId) }),
      ) as Promise<DivisionResponse[]>,
  });
}

export function useFormFields(slug: string, eventId: string) {
  const client = useApi();
  return useQuery({
    queryKey: eventKeys.fields(slug, eventId),
    queryFn: () =>
      call(
        client.GET('/api/v1/orgs/{orgSlug}/events/{eventId}/form-fields', {
          params: eventPath(slug, eventId),
        }),
      ) as Promise<FormFieldResponse[]>,
  });
}

export function useStructureCheck(slug: string, eventId: string) {
  const client = useApi();
  return useQuery({
    queryKey: eventKeys.check(slug, eventId),
    queryFn: () =>
      call(
        client.GET('/api/v1/orgs/{orgSlug}/events/{eventId}/structure/check', {
          params: eventPath(slug, eventId),
        }),
      ) as Promise<StructureCheckResponse>,
  });
}

/** Depois de mexer na estrutura: divisões, campos e a verificação ficam velhos juntos. */
export function useInvalidateStructure(slug: string, eventId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: eventKeys.event(slug, eventId) });
}
