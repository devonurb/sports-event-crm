import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Token opaco de CSPRNG em base64url. Padrão 32 bytes (256 bits); mínimo 16 (SECURITY-LGPD §7.2). */
export function randomToken(bytes = 32): string {
  if (bytes < 16) throw new RangeError('tokens precisam de pelo menos 128 bits');
  return randomBytes(bytes).toString('base64url');
}

/**
 * Hash para guardar tokens que autenticam (sessão, verificação, redefinição). Tokens têm entropia alta,
 * então SHA-256 basta: não há o que adivinhar por dicionário, ao contrário de senhas.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function hmacSha256(key: Buffer | string, data: string): string {
  return createHmac('sha256', key).update(data, 'utf8').digest('base64url');
}

/** Comparação em tempo constante de textos (tamanhos diferentes retornam false sem vazar onde difere). */
export function safeEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a, 'utf8').digest();
  const right = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(left, right) && a.length === b.length;
}
