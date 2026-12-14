import { describe, expect, it } from 'vitest';
import { emailSchema, loginRequestSchema, mfaVerifyRequestSchema, signupRequestSchema } from './auth.js';

describe('contratos de autenticação', () => {
  it('normaliza e-mail', () => {
    expect(emailSchema.parse('  Ana@Example.COM ')).toBe('ana@example.com');
    expect(emailSchema.safeParse('ana@').success).toBe(false);
  });

  it('senha nova: 12 a 128 caracteres, sem regra de composição', () => {
    const base = { email: 'a@b.co', fullName: 'Ana' };
    expect(signupRequestSchema.safeParse({ ...base, password: 'curta' }).success).toBe(false);
    expect(signupRequestSchema.safeParse({ ...base, password: 'todas minusculas ok' }).success).toBe(true);
    expect(signupRequestSchema.safeParse({ ...base, password: 'x'.repeat(129) }).success).toBe(false);
  });

  it('recusa campos desconhecidos', () => {
    expect(loginRequestSchema.safeParse({ email: 'a@b.co', password: 'x', admin: true }).success).toBe(false);
  });

  it('MFA aceita código ou código de recuperação, não os dois', () => {
    expect(mfaVerifyRequestSchema.safeParse({ code: '123456' }).success).toBe(true);
    expect(mfaVerifyRequestSchema.safeParse({ recoveryCode: 'ABCD-EFGH-JKLM' }).success).toBe(true);
    expect(mfaVerifyRequestSchema.safeParse({ code: '12345' }).success).toBe(false);
    expect(mfaVerifyRequestSchema.safeParse({ code: '123456', recoveryCode: 'ABCD-EFGH-JKLM' }).success).toBe(
      false,
    );
  });
});
