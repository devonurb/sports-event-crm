/**
 * Redação de dados pessoais e segredos em logs (SECURITY-LGPD §12.1).
 * Duas camadas: por nome de campo (qualquer profundidade) e por padrão no texto (e-mail, CPF, CNPJ).
 * Logs nunca devem precisar de dado pessoal para diagnóstico: use IDs e `requestId`.
 */
export const REDACTED = '[REDACTED]';

const SENSITIVE_KEY =
  /^(email|e-?mail|phone|telefone|password|passwordhash|newpassword|secret|.*secret|token|.*token|cookie|set-cookie|authorization|answers|document|documentnumber|documentenc|documenthash|cpf|cnpj|birthdate|address|.*enc|.*encrypted|x-csrf-token|verificationcode|recoverycode|mfacode)$/i;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const CPF_RE = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const CNPJ_RE = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g;

const MAX_DEPTH = 8;

export function redactString(value: string): string {
  return value.replace(EMAIL_RE, REDACTED).replace(CNPJ_RE, REDACTED).replace(CPF_RE, REDACTED);
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

export function redactDeep(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return '[TRUNCATED]';
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);

  if (value instanceof Date) return value;
  if (value instanceof Error) {
    return {
      type: value.name,
      message: redactString(value.message),
      stack: value.stack ? redactString(value.stack) : undefined,
    };
  }
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, depth + 1, seen));

  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = isSensitiveKey(key) ? REDACTED : redactDeep(item, depth + 1, seen);
  }
  return out;
}

/** Caminho da URL sem query string: filtros podem conter nome ou documento (`?q=`). */
export function safeUrlPath(url: string | undefined): string {
  if (!url) return '';
  const index = url.indexOf('?');
  return index === -1 ? url : `${url.slice(0, index)}?[query omitted]`;
}
