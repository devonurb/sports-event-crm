import { randomBytes } from 'node:crypto';
import { open, seal, type Keyring } from './keyring.js';

/**
 * Criptografia em envelope (SECURITY-LGPD §7.1): cada organização tem uma chave de dados (DEK) de 256 bits; a DEK é
 * guardada cifrada pela chave mestra (KEK). Destruir a DEK torna ilegíveis os dados da organização, inclusive em
 * backups (crypto-shredding).
 */
export interface KeyEncryptionService {
  /** Cifra a DEK. `context` entra como AAD (ex.: `organizations.data_key:<id>`). */
  wrap(dataKey: Buffer, context: string): Promise<Buffer>;
  unwrap(wrapped: Buffer, context: string): Promise<Buffer>;
}

/**
 * KEK local: o chaveiro da plataforma (secret manager) faz o papel do KMS. Mantém a mesma interface de um KMS
 * de nuvem, que pode substituí-lo sem mudar quem chama (ADR-0021).
 */
export class LocalKeyEncryptionService implements KeyEncryptionService {
  constructor(private readonly keyring: Keyring) {}

  async wrap(dataKey: Buffer, context: string): Promise<Buffer> {
    return seal(this.keyring, dataKey, `kek:${context}`);
  }

  async unwrap(wrapped: Buffer, context: string): Promise<Buffer> {
    const key = open(this.keyring, wrapped, `kek:${context}`);
    if (key.length !== 32) throw new Error('Chave de dados com tamanho inválido');
    return key;
  }
}

export function generateDataKey(): Buffer {
  return randomBytes(32);
}

const ringOf = (dataKey: Buffer): Keyring => ({ current: 1, keys: new Map([[1, dataKey]]) });

/** Cifra um valor com a DEK. A AAD amarra o valor à organização e à coluna (`<org>:<tabela.coluna>`). */
export function encryptWithDataKey(dataKey: Buffer, plaintext: Buffer | string, aad: string): Buffer {
  return seal(ringOf(dataKey), Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(plaintext, 'utf8'), aad);
}

export function decryptWithDataKey(dataKey: Buffer, ciphertext: Buffer, aad: string): Buffer {
  return open(ringOf(dataKey), ciphertext, aad);
}
