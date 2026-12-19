# ADR-0021: Chave de dados por organização com KEK local até o KMS de nuvem

- **Situação:** Aceita
- **Data:** 2026-12-19
- **Referência:** SECURITY-LGPD §7.1; `packages/crypto/src/envelope.ts`; `apps/api/src/modules/organizations/data-keys.service.ts`

## Contexto

SECURITY-LGPD §7.1 pede uma chave de dados (DEK) por organização guardada embrulhada por uma chave mestra no KMS. A conta
de nuvem com KMS e região Brasil ainda não existe (dependência externa do S2).

## Decisão

- Cada organização ganha uma DEK AES-256 aleatória na criação, guardada em `organizations.data_key_ciphertext`
  embrulhada pela KEK. Campos sensíveis (hoje `organizations.document_enc`) são cifrados com AES-256-GCM e AAD
  `<id da organização>:<tabela.coluna>`, que impede mover um valor cifrado para outra linha ou coluna.
- A KEK vem de uma interface `KeyEncryptionService` (`wrap`/`unwrap` com contexto). A implementação atual,
  `LocalKeyEncryptionService`, usa o keyring da plataforma (`ENCRYPTION_KEYS`) com AAD `kek:organizations.data_key:<id>`.
  A troca pelo KMS de nuvem muda só essa implementação.
- A DEK aberta fica em memória por 15 minutos, por processo.
- Unicidade do documento: HMAC-SHA-256 com chave própria e versionada (`DOCUMENT_HASH_KEYS`), não com a DEK, para
  funcionar entre organizações.

## Consequências

Até o KMS, quem tem `ENCRYPTION_KEYS` abre todas as DEKs: a proteção contra vazamento do banco existe, mas a separação de
deveres que o KMS daria (auditoria de uso da chave, revogação) ainda não. Migrar para o KMS será re-embrulhar as DEKs
(sem recifrar dados). Apagar a DEK de uma organização torna seus campos cifrados ilegíveis, o que serve à eliminação.
