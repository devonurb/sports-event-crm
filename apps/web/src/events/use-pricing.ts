import { useQuery } from '@tanstack/react-query';
import type {
  BatchResponse,
  CouponResponse,
  DocumentResponse,
  PublicationCheckResponse,
} from '@crm/validation';
import { useApi } from '../lib/api-context.js';
import { call } from '../lib/problem.js';
import { eventKeys } from './use-events.js';

/** Chaves debaixo da chave do evento: `useInvalidateStructure` invalida tudo junto. */
export const pricingKeys = {
  batches: (slug: string, id: string, divisionId: string) =>
    [...eventKeys.event(slug, id), 'batches', divisionId] as const,
  coupons: (slug: string, id: string) => [...eventKeys.event(slug, id), 'coupons'] as const,
  documents: (slug: string, id: string) => [...eventKeys.event(slug, id), 'documents'] as const,
  publication: (slug: string, id: string) => [...eventKeys.event(slug, id), 'publication'] as const,
};

const eventPath = (slug: string, eventId: string) => ({ path: { orgSlug: slug, eventId } });

export function useBatches(slug: string, eventId: string, divisionId: string) {
  const client = useApi();
  return useQuery({
    queryKey: pricingKeys.batches(slug, eventId, divisionId),
    queryFn: () =>
      call(
        client.GET('/api/v1/orgs/{orgSlug}/events/{eventId}/divisions/{divisionId}/batches', {
          params: { path: { orgSlug: slug, eventId, divisionId } },
        }),
      ) as Promise<BatchResponse[]>,
  });
}

export function useCoupons(slug: string, eventId: string) {
  const client = useApi();
  return useQuery({
    queryKey: pricingKeys.coupons(slug, eventId),
    queryFn: () =>
      call(
        client.GET('/api/v1/orgs/{orgSlug}/events/{eventId}/coupons', { params: eventPath(slug, eventId) }),
      ) as Promise<CouponResponse[]>,
  });
}

export function useDocuments(slug: string, eventId: string) {
  const client = useApi();
  return useQuery({
    queryKey: pricingKeys.documents(slug, eventId),
    queryFn: () =>
      call(
        client.GET('/api/v1/orgs/{orgSlug}/events/{eventId}/documents', { params: eventPath(slug, eventId) }),
      ) as Promise<DocumentResponse[]>,
  });
}

export function usePublicationCheck(slug: string, eventId: string, enabled: boolean) {
  const client = useApi();
  return useQuery({
    queryKey: pricingKeys.publication(slug, eventId),
    enabled,
    queryFn: () =>
      call(
        client.GET('/api/v1/orgs/{orgSlug}/events/{eventId}/publication-check', {
          params: eventPath(slug, eventId),
        }),
      ) as Promise<PublicationCheckResponse>,
  });
}

/** Reais digitados ("89,90") ↔ centavos. */
export function parseReais(raw: string): number | null {
  const cleaned = raw.trim().replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}

export const reais = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
