import { useQuery } from '@tanstack/react-query';
import { useApi } from '../lib/api-context.js';
import { ApiProblem, call } from '../lib/problem.js';

export const ACCOUNT_QUERY_KEY = ['account'] as const;

/** Conta da sessão atual; `null` se não houver sessão. */
export function useAccount() {
  const client = useApi();
  return useQuery({
    queryKey: ACCOUNT_QUERY_KEY,
    queryFn: async () => {
      try {
        return await call(client.GET('/api/v1/account'));
      } catch (error) {
        if (error instanceof ApiProblem && error.status === 401) return null;
        throw error;
      }
    },
    retry: false,
    staleTime: 30_000,
  });
}
