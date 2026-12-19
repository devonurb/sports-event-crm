import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { keyVersionOf, open, parseKeyring, seal } from './keyring.js';
import { hashToken, randomToken, safeEqual } from './tokens.js';
import { base32Decode, base32Encode, hotp, otpauthUri, totpStep, verifyTotp } from './totp.js';

const key = () => randomBytes(32).toString('base64');

describe('keyring', () => {
  it('cifra e decifra com AAD; recusa AAD trocada ou conteúdo alterado', () => {
    const ring = parseKeyring(`1:${key()}`);
    const sealed = seal(ring, 'segredo', 'users.mfa_secret:a');
    expect(open(ring, sealed, 'users.mfa_secret:a').toString()).toBe('segredo');
    expect(() => open(ring, sealed, 'users.mfa_secret:b')).toThrow('Texto cifrado inválido');
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => open(ring, tampered, 'users.mfa_secret:a')).toThrow('Texto cifrado inválido');
  });

  it('rotação: cifra com a maior versão e ainda lê a antiga', () => {
    const k1 = key();
    const old = seal(parseKeyring(`1:${k1}`), 'x', 'aad');
    const ring = parseKeyring(`1:${k1}, 2:${key()}`);
    expect(keyVersionOf(seal(ring, 'x', 'aad'))).toBe(2);
    expect(open(ring, old, 'aad').toString()).toBe('x');
    expect(() => open(parseKeyring(`2:${key()}`), old, 'aad')).toThrow(/versão de chave desconhecida/);
  });

  it('valida o chaveiro sem expor a chave', () => {
    expect(() => parseKeyring('1:c2VncmVkbw==')).toThrow(/não tem 32 bytes/);
    expect(() => parseKeyring('1:c2VncmVkbw==')).not.toThrow(/c2Vn/);
    expect(() => parseKeyring('')).toThrow(/nenhuma chave/);
    const k = key();
    expect(() => parseKeyring(`1:${k},1:${k}`)).toThrow(/repetida/);
  });
});

describe('tokens', () => {
  it('gera 256 bits por padrão e recusa menos de 128', () => {
    expect(Buffer.from(randomToken(), 'base64url')).toHaveLength(32);
    expect(() => randomToken(8)).toThrow(RangeError);
    expect(hashToken('a')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('compara em tempo constante', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('TOTP (RFC 6238)', () => {
  // Vetor da RFC 6238, apêndice B (SHA-1, segredo ASCII "12345678901234567890"); 8 dígitos lá, 6 aqui.
  const secret = Buffer.from('12345678901234567890');

  it('confere com os vetores da RFC', () => {
    expect(hotp(secret, totpStep(59_000))).toBe('287082');
    expect(hotp(secret, totpStep(1_111_111_109_000))).toBe('081804');
    expect(hotp(secret, totpStep(2_000_000_000_000))).toBe('279037');
  });

  it('aceita ±1 passo e recusa código já usado', () => {
    const now = 1_111_111_109_000;
    const step = totpStep(now);
    expect(verifyTotp(secret, hotp(secret, step - 1), now, null)).toBe(step - 1);
    expect(verifyTotp(secret, hotp(secret, step + 1), now, null)).toBe(step + 1);
    expect(verifyTotp(secret, hotp(secret, step - 2), now, null)).toBeNull();
    expect(verifyTotp(secret, hotp(secret, step), now, step)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', now, null)).toBeNull();
  });

  it('base32 ida e volta e URI otpauth', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
    expect(otpauthUri(secret, 'ana@example.com', 'Sports CRM')).toMatch(
      /^otpauth:\/\/totp\/Sports%20CRM%3Aana%40example\.com\?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Sports\+CRM/,
    );
  });
});

describe('envelope', async () => {
  const { LocalKeyEncryptionService, generateDataKey, encryptWithDataKey, decryptWithDataKey, parseKeyring } =
    await import('./index.js');
  const kek = new LocalKeyEncryptionService(parseKeyring(`1:${Buffer.alloc(32, 7).toString('base64')}`));

  it('DEK cifrada pela KEK só abre no mesmo contexto', async () => {
    const dek = generateDataKey();
    const wrapped = await kek.wrap(dek, 'organizations.data_key:a');
    expect((await kek.unwrap(wrapped, 'organizations.data_key:a')).equals(dek)).toBe(true);
    await expect(kek.unwrap(wrapped, 'organizations.data_key:b')).rejects.toThrow();
  });

  it('valor cifrado com a DEK não abre em outra organização ou coluna', () => {
    const dek = generateDataKey();
    const ct = encryptWithDataKey(dek, '52998224725', 'org-a:organizations.document');
    expect(decryptWithDataKey(dek, ct, 'org-a:organizations.document').toString()).toBe('52998224725');
    expect(() => decryptWithDataKey(dek, ct, 'org-b:organizations.document')).toThrow();
    expect(() => decryptWithDataKey(generateDataKey(), ct, 'org-a:organizations.document')).toThrow();
  });
});
