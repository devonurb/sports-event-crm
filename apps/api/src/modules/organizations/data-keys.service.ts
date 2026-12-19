import { Inject, Injectable } from '@nestjs/common';
import {
  LocalKeyEncryptionService,
  decryptWithDataKey,
  encryptWithDataKey,
  generateDataKey,
  type KeyEncryptionService,
  type Keyring,
} from '@crm/crypto';
import { KEYRING } from '../../common/security/security.module';

const CACHE_MS = 15 * 60_000;
const kekContext = (organizationId: string) => `organizations.data_key:${organizationId}`;

/**
 * Chave de dados (DEK) por organização em envelope (SECURITY-LGPD §7.1; ADR-0021). A DEK decifrada fica em
 * memória por até 15 min e nunca vai para disco ou log. A AAD de cada valor é `<organização>:<tabela.coluna>`.
 */
@Injectable()
export class DataKeyService {
  private readonly kek: KeyEncryptionService;
  private readonly cache = new Map<string, { key: Buffer; expiresAt: number }>();

  constructor(@Inject(KEYRING) keyring: Keyring) {
    this.kek = new LocalKeyEncryptionService(keyring);
  }

  /** Nova DEK para uma organização: devolve a chave em claro (só para uso imediato) e a versão cifrada a gravar. */
  async create(organizationId: string): Promise<{ key: Buffer; wrapped: Buffer }> {
    const key = generateDataKey();
    const wrapped = await this.kek.wrap(key, kekContext(organizationId));
    this.cache.set(organizationId, { key, expiresAt: Date.now() + CACHE_MS });
    return { key, wrapped };
  }

  async key(organizationId: string, wrapped: Uint8Array | null): Promise<Buffer> {
    const cached = this.cache.get(organizationId);
    if (cached && cached.expiresAt > Date.now()) return cached.key;
    if (!wrapped) throw new Error('Organização sem chave de dados');
    const key = await this.kek.unwrap(Buffer.from(wrapped), kekContext(organizationId));
    this.cache.set(organizationId, { key, expiresAt: Date.now() + CACHE_MS });
    return key;
  }

  encrypt(key: Buffer, organizationId: string, column: string, plaintext: string): Buffer {
    return encryptWithDataKey(key, plaintext, `${organizationId}:${column}`);
  }

  decrypt(key: Buffer, organizationId: string, column: string, ciphertext: Uint8Array): string {
    return decryptWithDataKey(key, Buffer.from(ciphertext), `${organizationId}:${column}`).toString('utf8');
  }
}
