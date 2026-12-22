# Registros de decisão de arquitetura (ADR)

Uma ADR por decisão. Cada uma registra contexto, decisão e consequências. Para mudar uma decisão, escreva uma ADR nova
que **substitui** a anterior, e marque a antiga como `Substituída por ADR-XXXX`. Não reescreva o histórico.

| ADR | Título | Situação |
|---|---|---|
| [ADR-0001](0001-organizacao-ativa-na-rota.md) | Organização ativa na rota | Aceita |
| [ADR-0002](0002-envelope-de-resposta-sem-success.md) | Envelope de resposta sem `success` | Aceita |
| [ADR-0003](0003-zod-como-fonte-unica-dos-contratos.md) | Zod como fonte única dos contratos | Aceita |
| [ADR-0004](0004-pedido-publico-nao-sobrescreve-participante-existente.md) | Pedido público não sobrescreve participante existente | Aceita |
| [ADR-0005](0005-pending-unificado-com-reserva.md) | `PENDING` unificado com reserva | Aceita |
| [ADR-0006](0006-divisao-categoria-de-inscricao-e-categoria-de-classificacao.md) | Divisão, categoria de inscrição e categoria de classificação | Aceita |
| [ADR-0007](0007-regras-como-json-declarativo-de-operadores-fechados.md) | Regras como JSON declarativo de operadores fechados | Aceita |
| [ADR-0008](0008-ledger-de-custodia-e-obrigacoes.md) | Ledger de custódia e obrigações | Aceita |
| [ADR-0009](0009-escopo-organization-ou-event-por-permissao.md) | Escopo `ORGANIZATION` ou `EVENT` por permissão | Aceita |
| [ADR-0010](0010-dado-de-saude-so-com-o-proprietario-por-padrao.md) | Dado de saúde só com o Proprietário por padrão | Aceita |
| [ADR-0011](0011-sem-acesso-automatico-ao-evento-criado.md) | Sem acesso automático ao evento criado | Aceita |
| [ADR-0012](0012-evento-gratuito-em-producao-antes-de-pagamento-m2.md) | Evento gratuito em produção antes de pagamento (M2) | Aceita |
| [ADR-0013](0013-versoes-das-dependencias-principais.md) | Versões das dependências principais | Aceita |
| [ADR-0014](0014-seaweedfs-como-s3-local-no-lugar-do-minio.md) | SeaweedFS como S3 local no lugar do MinIO | Aceita |
| [ADR-0015](0015-contexto-de-rls-por-transacao.md) | Contexto de RLS por transação | Aceita |
| [ADR-0016](0016-testes-de-integracao-em-banco-temporario.md) | Testes de integração em banco temporário | Aceita |
| [ADR-0017](0017-limites-de-login-no-redis-falham-fechado.md) | Limites de login no Redis falham fechado; verificação de senha vazada falha aberta | Aceita |
| [ADR-0018](0018-outbox-com-segredos-selados.md) | Outbox de e-mail com segredos selados e worker com papel próprio | Aceita |
| [ADR-0019](0019-sessao-por-cookie-e-csrf-vinculado.md) | Sessão opaca em cookie e CSRF vinculado à sessão | Aceita |
| [ADR-0020](0020-token-de-convite-com-id-da-organizacao.md) | Token de convite leva o id da organização | Aceita |
| [ADR-0021](0021-envelope-de-chaves-com-kek-local.md) | Chave de dados por organização com KEK local até o KMS de nuvem | Aceita |
| [ADR-0022](0022-cache-de-permissoes-por-versao.md) | Cache de permissões pela versão da membership | Aceita |
| [ADR-0023](0023-motor-em-pacote-e-modelos-em-codigo.md) | Motor de modalidades em pacote próprio e modelos servidos do código | Aceita |
| [ADR-0024](0024-versoes-imutaveis-de-divisao-e-categoria.md) | Versões imutáveis de divisão e categoria, editadas no lugar até a primeira inscrição | Aceita |
| [ADR-0025](0025-superficie-publica-por-resolvedor-e-transacao-somente-leitura.md) | Superfície pública por resolvedor `SECURITY DEFINER` e transação somente leitura, com cache que falha aberto | Aceita |
| [ADR-0026](0026-gateway-asaas.md) | Asaas como gateway de pagamento | Aceita |
| [ADR-0027](0027-pedido-serializado-pelo-evento.md) | Pedido público serializado pela linha do evento, com regras de inscrição fechadas no S5 | Aceita |
| [ADR-0028](0028-plataforma-recebe-e-repassa-em-dois-dias-uteis.md) | A plataforma recebe os pagamentos e repassa ao organizador em 2 dias úteis | Aceita |
