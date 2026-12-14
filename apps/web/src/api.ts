import { createApiClient } from '@crm/api-client';
import { createStepUpBridge } from './lib/step-up.js';

export const stepUp = createStepUpBridge();

// Mesmo origin: em dev via proxy do Vite, em produção atrás do mesmo domínio.
export const api = createApiClient({
  baseUrl: window.location.origin,
  onStepUpRequired: () => stepUp.request(),
});
