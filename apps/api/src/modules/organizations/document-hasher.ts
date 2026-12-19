import { Inject, Injectable } from '@nestjs/common';
import { hmacSha256, parseKeyring, type Keyring } from '@crm/crypto';
import { normalizeDocument } from '@crm/shared-types';
import { ENV, type Env } from '../../config/env';

/**
 * HMAC de CPF/CNPJ com chave de plataforma versionada (SECURITY-LGPD §7.1): unicidade e busca exata sem
 * guardar o documento em claro. A versão vai junto do hash para permitir rotação.
 */
@Injectable()
export class DocumentHasher {
  private readonly ring: Keyring;

  constructor(@Inject(ENV) env: Env) {
    this.ring = parseKeyring(env.DOCUMENT_HASH_KEYS);
  }

  hash(document: string, version = this.ring.current): { hash: string; version: number } {
    const key = this.ring.keys.get(version);
    if (!key) throw new Error(`Versão ${version} da chave de documentos ausente`);
    return { hash: hmacSha256(key, `doc:${normalizeDocument(document)}`), version };
  }
}
