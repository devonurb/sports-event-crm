/** Aceita só caminhos internos em `?next=` (evita redirecionamento aberto). */
export function safeNext(value: string | null, fallback = '/conta'): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback;
  return value;
}
