import { z } from 'zod';

/**
 * Contratos de identidade e sessão (API §3.1). Usados pela API (validação e OpenAPI) e pelos formulários web.
 */

/** E-mail normalizado: sem espaços nas pontas e em minúsculas (o banco exige minúsculas, migração identity). */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'E-mail inválido' }).max(254));

/**
 * Política de senha (SECURITY-LGPD §7.2): 12 a 128 caracteres, sem regras de composição.
 * Senhas vazadas são recusadas no servidor (código `PASSWORD_BREACHED` em `errors[]`).
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN, { error: `Use pelo menos ${PASSWORD_MIN} caracteres` })
  .max(PASSWORD_MAX, { error: `Use no máximo ${PASSWORD_MAX} caracteres` });

const tokenSchema = z
  .string()
  .min(20)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);
const totpCodeSchema = z.string().regex(/^\d{6}$/, { error: 'Informe os 6 dígitos' });

export const signupRequestSchema = z.strictObject({
  email: emailSchema,
  password: newPasswordSchema,
  fullName: z.string().trim().min(1, { error: 'Informe seu nome' }).max(120),
});

export const loginRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1, { error: 'Informe a senha' }).max(PASSWORD_MAX),
});

export const emailRequestSchema = z.strictObject({ email: emailSchema });
export const tokenRequestSchema = z.strictObject({ token: tokenSchema });
export const resetPasswordRequestSchema = z.strictObject({
  token: tokenSchema,
  newPassword: newPasswordSchema,
});

/** Exatamente um dos dois: código do aplicativo ou código de recuperação. */
export const mfaVerifyRequestSchema = z
  .strictObject({
    code: totpCodeSchema.optional(),
    recoveryCode: z.string().trim().min(8).max(32).optional(),
  })
  .refine((v) => (v.code === undefined) !== (v.recoveryCode === undefined), {
    error: 'Informe o código do aplicativo ou um código de recuperação',
  });
export const mfaEnableRequestSchema = z.strictObject({ code: totpCodeSchema });

// Respostas

export const acceptedResponseSchema = z.object({ status: z.literal('accepted') });
export const loginResponseSchema = z.object({ mfaRequired: z.boolean() });
export const csrfResponseSchema = z.object({ csrfToken: z.string() });
export const okResponseSchema = z.object({ ok: z.literal(true) });

export const accountResponseSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  fullName: z.string(),
  emailVerified: z.boolean(),
  mfaEnabled: z.boolean(),
  /** Sessão parcial: senha conferida, falta o código de MFA. */
  mfaPending: z.boolean(),
  organizations: z.array(
    z.object({ slug: z.string(), name: z.string(), role: z.string(), roleName: z.string() }),
  ),
});

export const sessionSummarySchema = z.object({
  id: z.uuid(),
  current: z.boolean(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
});
export const sessionListResponseSchema = z.array(sessionSummarySchema);

export const mfaSetupResponseSchema = z.object({ secret: z.string(), otpauthUri: z.string() });
export const recoveryCodesResponseSchema = z.object({ recoveryCodes: z.array(z.string()) });

export type SignupRequest = z.infer<typeof signupRequestSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;
export type MfaVerifyRequest = z.infer<typeof mfaVerifyRequestSchema>;
export type AccountResponse = z.infer<typeof accountResponseSchema>;
export type SessionSummary = z.infer<typeof sessionSummarySchema>;
