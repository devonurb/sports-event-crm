# ADR-0025: Superfície pública por resolvedor `SECURITY DEFINER` e transação somente leitura, com cache que falha aberto

- **Situação:** Aceita
- **Data:** 2026-12-21
- **Referência:** API §4; DATABASE §8.3; migração `20261221000000_pricing_documents`; `apps/api/src/modules/public`

## Contexto

DATABASE §8.3 previa um papel `app_public` com políticas próprias e views de colunas públicas para a página do
evento. Na prática, cada leitura pública precisa de várias tabelas (evento, divisões, categorias, lotes, inventário,
documentos, campos do formulário, taxa da organização): seriam uma view e uma política para cada, e um segundo pool de
conexões. Errar uma política abriria dados de todas as organizações de uma vez.

## Decisão

- Duas funções `SECURITY DEFINER` respondem só "a qual organização isto pertence, se é público":
  `crm_public_event(slug)` (evento `PUBLISHED`, `IN_PROGRESS`, `COMPLETED` ou `CANCELLED`, de organização não suspensa)
  e `crm_public_document_version(id)` (mesma condição). Nada mais sai delas. Como o dono das tabelas também está sob
  RLS forçada, policies `public_resolver`/`uniqueness_probe` só de leitura e só para o dono permitem que as funções
  enxerguem as linhas.
- Com a organização em mãos, a leitura roda em `TenantDb.run({ organizationId, userId: null })` — a RLS de tenant
  continua valendo, então uma consulta errada não atravessa organizações — e a transação vira `READ ONLY`.
- Cada handler projeta só campos públicos, com schema próprio (`publicEventResponseSchema` etc.). Vagas saem em faixas
  (`AVAILABLE`, `FEW_LEFT` < 10%, `SOLD_OUT`, `UNAVAILABLE`), nunca em números.
- Cache no Redis (`crm:pub:*`: página 30 s, disponibilidade 5 s, formulário 60 s) e `Cache-Control: public` para CDN;
  versão de documento é `immutable`. O cache **falha aberto**: sem Redis, a leitura vai ao banco. Escritas que mudam a
  página (evento, lotes, documentos, publicação, pausa) apagam as chaves do slug; isso roda antes do commit, então uma
  leitura concorrente pode regravar o valor antigo por até um TTL. Estrutura (divisões e categorias) não invalida: fica
  velha por até 30 s.
- `POST` públicos (elegibilidade e cotação) usam o CSRF anônimo (ADR-0019) e limite de 60 por minuto por IP.

## Consequências

Um só papel de aplicação, e a RLS de tenant protege também o caminho público. O papel `app_public` fica sem uso. A
página do evento é renderizada no cliente (`/e/:slug`) com título e descrição ajustados; pré-renderização no servidor
para SEO fica para quando houver CDN (o `Cache-Control` já está pronto para ela).
