import { useEffect, useState } from 'react';

/**
 * Token de um link de e-mail (`#token=...`). O token vai no fragmento para não chegar a logs de servidor,
 * proxies ou ao cabeçalho Referer (SECURITY §4). É lido uma vez e retirado da barra de endereço em seguida.
 */
export function readHashToken(hash: string = window.location.hash): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get('token');
}

export function useHashToken(): string | null {
  const [token] = useState(() => readHashToken());
  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search,
      );
    }
  }, []);
  return token;
}
