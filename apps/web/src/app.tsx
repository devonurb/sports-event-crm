import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiClient } from '@crm/api-client';
import { ApiProvider } from './lib/api-context.js';
import { StepUpProvider, type StepUpBridge } from './lib/step-up.js';

/** Provedores comuns ao app e aos testes. O roteador fica por fora (browser em produção, memória nos testes). */
export function AppProviders({
  client,
  queryClient,
  stepUp,
  children,
}: {
  client: ApiClient;
  queryClient: QueryClient;
  stepUp: StepUpBridge;
  children: ReactNode;
}) {
  return (
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <StepUpProvider bridge={stepUp}>{children}</StepUpProvider>
      </ApiProvider>
    </QueryClientProvider>
  );
}
