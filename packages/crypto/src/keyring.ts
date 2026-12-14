import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Criptografia na aplicação com a chave da plataforma (SECURITY-LGPD §7.1, §7.2): AES-256-GCM com AAD.
 *
 * Formato do texto cifrado: [versão da chave: 1 byte][IV: 12][tag: 16][conteúdo].
 * A AAD amarra o texto cifrado ao seu lugar (ex.: `users.mfa_secret:<id do usuário>`), então copiar o valor
 * de uma linha para outra não decifra. Novas cifragens usam a maior versão; as antigas continuam legíveis
 * enquanto a versão estiver no chaveiro (rotação sem migração em massa).
 *
 * Em produção o chaveiro vem do secret manager; com o KMS (S2) a chave de cada organização será cifrada por ele.
 */
export interface Keyring {
  readonly current: number;
  readonly keys: ReadonlyMap<number, Buffer>;
}

const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER = 1 + IV_BYTES + TAG_BYTES;

/** Lê `"1:<base64 32 bytes>,2:<base64 32 bytes>"`. A mensagem de erro nunca inclui o material da chave. */
export function parseKeyring(spec: string): Keyring {
  const keys = new Map<number, Buffer>();
  for (const part of spec
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)) {
    const sep = part.indexOf(':');
    const version = Number(part.slice(0, sep));
    const key = Buffer.from(part.slice(sep + 1), 'base64');
    if (sep < 1 || !Number.isInteger(version) || version < 1 || version > 255) {
      throw new Error('Chaveiro inválido: versão deve ser inteiro de 1 a 255');
    }
    if (key.length !== 32)
      throw new Error(`Chaveiro inválido: a chave da versão ${version} não tem 32 bytes`);
    if (keys.has(version)) throw new Error(`Chaveiro inválido: versão ${version} repetida`);
    keys.set(version, key);
  }
  if (keys.size === 0) throw new Error('Chaveiro inválido: nenhuma chave');
  return { current: Math.max(...keys.keys()), keys };
}

export function seal(ring: Keyring, plaintext: Buffer | string, aad: string): Buffer {
  const key = ring.keys.get(ring.current)!;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([Buffer.from([ring.current]), iv, cipher.getAuthTag(), body]);
}

/** Decifra; lança erro genérico se a chave não existir, a AAD não conferir ou o conteúdo foi alterado. */
export function open(ring: Keyring, sealed: Uint8Array, aad: string): Buffer {
  const buf = Buffer.from(sealed);
  if (buf.length < HEADER) throw new Error('Texto cifrado inválido');
  const key = ring.keys.get(buf[0]!);
  if (!key) throw new Error('Texto cifrado com versão de chave desconhecida');
  const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(1, 1 + IV_BYTES));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(buf.subarray(1 + IV_BYTES, HEADER));
  try {
    return Buffer.concat([decipher.update(buf.subarray(HEADER)), decipher.final()]);
  } catch {
    throw new Error('Texto cifrado inválido');
  }
}

/** Versão da chave usada num texto cifrado (para reescrever com a atual numa rotação). */
export function keyVersionOf(sealed: Uint8Array): number {
  return sealed[0] ?? 0;
}
