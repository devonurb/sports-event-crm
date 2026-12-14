import { createApiClient } from '@crm/api-client';

// Mesmo origin: em dev via proxy do Vite, em produção atrás do mesmo domínio.
export const api = createApiClient({ baseUrl: window.location.origin });
