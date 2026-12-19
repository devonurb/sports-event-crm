import { z } from 'zod';

/**
 * Variáveis de ambiente validadas na subida: a API não sobe com configuração inválida.
 * Segredos vêm do secret manager em produção (SECURITY-LGPD §12.2), nunca de arquivo versionado.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Conexão com o papel de login da aplicação (membro de `app_user`, sem BYPASSRLS). */
  APP_DATABASE_URL: z.string().startsWith('postgresql://'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  /** Redis: limites de requisição e bloqueio progressivo de login (API §2.8). */
  REDIS_URL: z.string().regex(/^rediss?:\/\//),
  /** Chaveiro da plataforma (`1:<base64 32 bytes>,...`) para segredos TOTP e dados selados da outbox. */
  ENCRYPTION_KEYS: z.string().min(1),
  /**
   * Chaves do HMAC de documentos (CPF/CNPJ), mesmo formato do chaveiro. Permite unicidade e busca exata sem guardar o
   * documento em claro; a versão fica gravada junto do hash para rotação (SECURITY-LGPD §7.1).
   */
  DOCUMENT_HASH_KEYS: z.string().min(1),
  /** Chave do HMAC que amarra o token CSRF à sessão (API §3.1). */
  CSRF_SECRET: z.string().min(32),
  /** Verificação de senha vazada (k-anonymity, SECURITY-LGPD §7.2). `off` só em teste e desenvolvimento sem rede. */
  PASSWORD_BREACH_CHECK: z.enum(['hibp', 'off']).default('hibp'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_VERSION: z.string().default('0.0.0'),
});

export type Env = z.infer<typeof envSchema>;

export const ENV = Symbol('ENV');

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    // Mostra só os nomes das variáveis com problema, nunca os valores (podem ser segredos).
    const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Configuração inválida: ${names}`);
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.PASSWORD_BREACH_CHECK === 'off') {
    throw new Error('Configuração inválida: PASSWORD_BREACH_CHECK não pode ser off em produção');
  }
  return parsed.data;
}
