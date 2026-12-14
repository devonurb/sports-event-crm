import type { ApiClient } from '@crm/api-client';
import { HealthStatus } from './health-status.js';

export function App({ client }: { client: ApiClient }) {
  return (
    <main>
      <h1>Sports Event CRM</h1>
      <HealthStatus client={client} />
    </main>
  );
}
