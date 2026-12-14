import { useQuery } from '@tanstack/react-query';
import type { ApiClient } from '@crm/api-client';

export function HealthStatus({ client }: { client: ApiClient }) {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: async () => {
      // A API responde 503 com o mesmo corpo quando degradada; openapi-fetch o põe em `error`.
      const { data, error } = await client.GET('/api/v1/health');
      const body = data ?? error;
      if (!body) throw new Error('Resposta vazia');
      return body.data;
    },
    retry: false,
  });

  if (health.isPending) return <p role="status">Verificando a API…</p>;
  if (health.isError) return <p role="alert">API indisponível.</p>;
  return (
    <p role="status">
      API {health.data.status === 'ok' ? 'operacional' : 'degradada'} (versão {health.data.version}).
    </p>
  );
}
