# Segurança e Proteção de Dados (LGPD)

**Versão:** 0.1 (rascunho) · Relacionado: [PRD](../01-PRODUCT/PRD.md), [RBAC](RBAC.md),
[API](../04-API/API-SPECIFICATION.md), [DATABASE](../03-DATABASE/DATABASE.md)

> **Aviso.** Este documento traduz requisitos legais e de segurança em requisitos de produto e engenharia. Ele **não**
> substitui parecer jurídico, Relatório de Impacto à Proteção de Dados (RIPD) revisado por advogado nem teste de
> intrusão profissional. Os pontos marcados **[Jurídico]** precisam de validação antes do lançamento.

## 1. Escopo e objetivos

| Objetivo | Como se mede |
|---|---|
| Nenhum organizador acessa dados de outro | Zero falhas no teste de acesso cruzado em todo endpoint (RBAC §11); RLS ativa em 100% das tabelas de tenant |
| Dados pessoais mínimos, com finalidade e base legal | Todo campo de coleta tem `purpose` e classe de dado; inventário (§6) sem lacunas |
| Dados de saúde e de menores com proteção reforçada | Criptografia na aplicação, acesso auditado por leitura, retenção curta |
| Pagamentos fora do escopo de cartão | Dados de cartão nunca tocam nossos servidores (§11) |
| Incidentes detectados e comunicados no prazo | Detecção < 24 h para eventos críticos; comunicação à ANPD no prazo regulamentar (§13) |
| Base de verificação reconhecida | OWASP ASVS 5.0 nível 2, com itens de nível 3 para autenticação, sessão e dados sensíveis |

## 2. Papéis no tratamento de dados **[Jurídico]**

A definição de controlador e operador depende de cada operação (LGPD art. 5º, VI e VII). Proposta de partida:

| Tratamento | Controlador | Plataforma | Fundamento da proposta |
|---|---|---|---|
| Dados dos inscritos coletados para um evento | Organizador | **Operadora** | O organizador decide o que coletar, para quê e por quanto tempo; a plataforma segue suas instruções (art. 39). |
| Conta do portal do atleta (login, lista unificada de inscrições) | **Plataforma** | Controladora | A plataforma decide a finalidade (dar ao atleta acesso às próprias inscrições em várias organizações). |
| Dados da equipe do organizador (usuários, logs de acesso) | **Plataforma** | Controladora | Necessários para segurança e prestação do serviço. |
| Dados da organização (cadastro, faturamento do SaaS) | **Plataforma** | Controladora | Relação contratual direta. |
| Logs de segurança e prevenção a fraude | **Plataforma** | Controladora | Legítimo interesse e obrigação legal (Marco Civil, art. 15). |

Consequências de produto:

- **Contrato de tratamento de dados (DPA)** aceito pelo organizador no cadastro, com versão registrada, definindo
  instruções, suboperadores, segurança, incidentes, eliminação ao fim do contrato e auditoria.
- Política de privacidade **da plataforma** (para o que ela controla) e um **modelo** de aviso de privacidade que o
  organizador adapta para seus eventos; o aviso do evento mostra o nome e o contato do encarregado do organizador.
- A plataforma **não** usa dados de inscritos para finalidades próprias (marketing, perfis, venda, treinamento de
  modelos de IA). Métricas da plataforma usam somente agregados anônimos.
- Lista pública de **suboperadores** (nuvem, gateway, e-mail, WhatsApp, antimalware) com país; mudança comunicada aos
  organizadores com antecedência mínima de 30 dias.

## 3. Princípios aplicados ao produto (LGPD art. 6º)

| Princípio | Requisito de produto |
|---|---|
| Finalidade | Cada campo do formulário tem `purpose` obrigatório, exibido ao participante ao lado do campo. |
| Adequação e necessidade | O construtor de formulário mostra alerta ao criar campo de classe `SENSITIVE` ou `HEALTH` e exige justificativa. Modelos padrão não pedem dado sensível. Documento é obrigatório só quando o evento exige (seguro, federação). |
| Livre acesso | Portal do atleta mostra todos os dados que ele forneceu, por organização, e permite exportá-los. |
| Qualidade | Atleta corrige os próprios dados no portal; atendimento corrige com auditoria. |
| Transparência | Aviso de privacidade em camadas no fluxo de inscrição: resumo de 5 linhas + link para o texto completo. |
| Segurança e prevenção | Este documento, §7 a §12. |
| Não discriminação | Regras de elegibilidade não podem usar campos de saúde (SPORTS-ENGINE §4). `sportSex` é a divisão esportiva do regulamento, com nome social respeitado em toda exibição. |
| Responsabilização | Auditoria (RBAC §10), inventário (§6), aceites versionados, RIPD (§14). |

## 4. Bases legais por tratamento **[Jurídico]**

| Tratamento | Base legal proposta | Observação |
|---|---|---|
| Dados cadastrais e esportivos necessários à inscrição | Execução de contrato (art. 7º, V) | O atleta contrata a participação no evento. |
| Documento de identificação | Execução de contrato; obrigação legal ou regulatória quando exigido por seguro ou federação (art. 7º, II) | |
| Pagamento e dados fiscais | Execução de contrato; obrigação legal (guarda contábil e fiscal) | |
| Comunicação operacional (confirmação, mudança de horário) | Execução de contrato | Não exige opt-in; não pode conter publicidade. |
| Marketing do organizador | Consentimento (art. 7º, I) ou legítimo interesse com opt-out, conforme avaliação | Padrão do produto: **consentimento**, desmarcado por padrão, separado dos termos. |
| Fotos e vídeos do evento | Consentimento ou autorização de uso de imagem, conforme o caso | Fora do MVP; não deve ser condição para se inscrever. |
| Atestado e informações de saúde | Art. 11: consentimento específico e destacado (I) ou cumprimento de obrigação regulatória (II, a) quando houver norma que exija | A hipótese de "tutela da saúde" (art. 11, II, f) é restrita a profissionais e serviços de saúde e autoridade sanitária; **não** usar como padrão para organizadores. O valor `HEALTH_PROTECTION` do enum `LegalBasis` fica reservado a esse caso específico. |
| Prevenção a fraude e segurança | Legítimo interesse (art. 7º, IX) e garantia de prevenção à fraude e segurança do titular (art. 11, II, g, quando aplicável) | Teste de balanceamento documentado. |
| Registros de acesso à aplicação | Obrigação legal (Marco Civil, art. 15) | Guarda mínima de 6 meses. |

O sistema grava a base legal em `consent_records.legal_basis` também quando ela **não** é consentimento: o registro
vira o histórico de "o que foi informado ao titular, sob qual fundamento, em que versão".

## 5. Crianças e adolescentes

Referências: LGPD art. 14; Estatuto da Criança e do Adolescente (criança: até 12 anos incompletos; adolescente: 12 a
18). A ANPD, no Enunciado CD/ANPD nº 1/2023, admitiu o tratamento de dados de crianças e adolescentes com base nas
hipóteses dos arts. 7º e 11, desde que observado o melhor interesse. **[Jurídico]** confirmar o enquadramento.

| Requisito | Implementação |
|---|---|
| Idade calculada, não declarada | A partir da data de nascimento, no servidor (PRD §7.1). |
| Responsável identificado | Menor de 18 anos só se inscreve com responsável maior de idade no mesmo pedido ou já vinculado (`guardianships`), com parentesco declarado. |
| Consentimento parental para crianças | Para menores de 12 anos, aceite específico do documento `MINOR_AUTHORIZATION` concedido pelo responsável (`granted_by` ≠ `subject`), com texto em linguagem clara sobre o que é coletado e por quê. |
| Coleta mínima | Formulários de divisões infantis não oferecem campos de marketing; o opt-in de marketing é do responsável, nunca do menor. |
| Contato | E-mail e telefone do menor são opcionais; toda comunicação vai ao responsável. |
| Visibilidade | Resultados públicos de menores (Fase 6) mostram nome abreviado por padrão. |
| Portal | O menor não tem conta própria no portal; o responsável gerencia. Ao completar 18 anos, o atleta pode reivindicar o próprio cadastro (`POST /me/claims`). |
| Verificação razoável | O responsável declara o vínculo e aceita termo de responsabilidade pela veracidade; o organizador pode exigir documento no credenciamento. |

## 6. Inventário de tratamentos (ROPA)

Mantido como código em `docs/privacy/processing-activities.yaml`, revisado a cada release que adiciona coleta ou
compartilhamento; o CI falha se uma migração criar coluna com dado pessoal sem entrada correspondente (lista de
colunas marcadas com comentário `@pii` no schema). Interface editável pelo organizador: versão 1.1 (PRD §4).

| Categoria | Exemplos | Finalidade | Base | Retenção padrão | Compartilhado com |
|---|---|---|---|---|---|
| Identificação | nome, nome social, nascimento, documento | Inscrição, elegibilidade, credenciamento | Contrato | Ver §9 | Gateway (nome, documento, e-mail), seguradora quando houver |
| Contato | e-mail, telefone | Comunicação operacional | Contrato | Ver §9 | Provedores de e-mail e WhatsApp |
| Esportivo | sexo esportivo, faixa, peso declarado, equipe, clube | Categoria e resultados | Contrato | Ver §9 | Cronometragem (Fase 6) |
| Saúde | atestado, condições declaradas | Exigência do regulamento ou da norma | Art. 11 (§4) | Até 90 dias após o evento | Ninguém, salvo equipe médica do evento |
| Financeiro | pedidos, valores, identificadores do gateway | Cobrança, reembolso, contabilidade | Contrato, obrigação legal | Prazo fiscal (§9) | Gateway |
| Navegação e segurança | IP, user-agent, logs de acesso | Segurança, Marco Civil | Obrigação legal, legítimo interesse | 6 meses (acesso), 12 meses (auditoria de segurança) | Ninguém |
| Aceites | versão do documento, data, IP | Prova de ciência e consentimento | Obrigação legal, legítimo interesse | Enquanto durar o tratamento + prazo prescricional | Ninguém |

## 7. Classificação e proteção de dados

| Classe | Exemplos | Em trânsito | Em repouso | Na aplicação | Acesso |
|---|---|---|---|---|---|
| **Pública** | nome do evento, preços | TLS | Criptografia do disco | — | Todos |
| **Interna** | configuração, métricas agregadas | TLS | Disco | — | Membros |
| **Pessoal** (`COMMON`) | nome, e-mail, telefone, respostas comuns | TLS | Disco | — | Projeções do RBAC §5 |
| **Pessoal identificador** | CPF e outros documentos | TLS | Disco | **Criptografado** (`document_enc`) + **HMAC** para busca (`document_hash`) | `participants.read_document` |
| **Sensível** (`SENSITIVE`, `HEALTH`) | respostas de saúde, atestados | TLS | Disco | **Criptografado** (`value_encrypted`, objeto no storage com chave própria) | `read_sensitive` / `read_health` + MFA, auditado por leitura |
| **Segredo** | chaves, tokens, senhas | TLS | Secret manager / KMS | Nunca em log, nunca no banco em claro | Somente serviços |

### 7.1. Criptografia na aplicação

- **Envelope encryption**: uma chave de dados (DEK) por organização, cifrada por uma chave mestra no KMS do provedor de
  nuvem; AES-256-GCM, nonce aleatório de 96 bits por valor, `organization_id` + nome da coluna como dado associado
  (impede copiar um valor cifrado de uma organização ou coluna para outra).
- DEKs ficam em cache em memória por até 15 min; o processo nunca grava DEK em disco ou log.
- **Encerramento de organização**: destruir a DEK torna ilegíveis os dados cifrados remanescentes, inclusive em
  backups (*crypto-shredding*), depois de cumprida a retenção legal dos dados financeiros, que não ficam cifrados com
  essa chave.
- **HMAC de documentos**: chave de plataforma versionada (`document_hash_key_version`); rotação recalcula os hashes por
  job a partir do valor decifrado, mantendo as duas versões aceitas durante a migração.

### 7.2. Senhas e segredos de autenticação

| Item | Regra |
|---|---|
| Hash de senha | Argon2id, `m = 19 MiB, t = 2, p = 1` (mínimo recomendado pela OWASP), parâmetros guardados no próprio hash para permitir atualização |
| Política de senha | Mínimo 12 caracteres, sem regras de composição; recusa senhas presentes em listas de vazamento (verificação por *k-anonymity*, sem enviar a senha) |
| Segredo TOTP | Cifrado com a chave da plataforma; janela de ±1 passo; código usado não é aceito de novo |
| Tokens (sessão, convite, reset, código do atleta, `publicToken`, `checkinToken`) | Gerados com CSPRNG, mínimo 128 bits; guardados como hash quando servem para autenticar |
| Comparação | Sempre em tempo constante |

## 8. Direitos dos titulares (art. 18)

| Direito | Canal | Prazo do produto | Como funciona |
|---|---|---|---|
| Confirmação e acesso | Portal do atleta ou formulário público | Imediato (formato simplificado); até 15 dias para declaração completa (art. 19) | Portal exporta JSON + PDF legível com todos os dados por organização |
| Correção | Portal ou atendimento | Imediato no portal; até 15 dias pelo organizador | Auditado; reavalia categorias de classificação se mudar fato de elegibilidade |
| Anonimização, bloqueio ou eliminação de dados desnecessários | Formulário | 15 dias | Atendimento avalia; ver §8.1 |
| Portabilidade | Portal | Imediato | Mesmo pacote do acesso, em formato estruturado |
| Eliminação de dados tratados com consentimento | Formulário ou portal | 15 dias | Ver §8.1 |
| Informação sobre compartilhamento | Aviso de privacidade + lista de suboperadores | — | |
| Revogação do consentimento | Portal, link de descadastro, formulário | Imediato | Novo registro de revogação; não afeta tratamentos com outra base |

Quando a plataforma é operadora (§2), a solicitação chega à fila do organizador (`data_subject_requests`), e a
plataforma só executa a ação técnica a pedido dele. Solicitação parada há mais de 10 dias gera alerta ao
proprietário.

### 8.1. Eliminação e anonimização

| Dado | Quando o titular pede eliminação |
|---|---|
| Inscrição futura não realizada | Cancelamento (com reembolso conforme política) e anonimização |
| Cadastro, contatos, respostas, documentos enviados | Anonimizados: nome → "Participante removido", documento e contatos apagados, respostas e arquivos apagados |
| Pedidos, pagamentos, ledger | **Mantidos** pelo prazo fiscal, vinculados a um identificador sem dados pessoais diretos; o nome do comprador na nota/recibo segue a obrigação fiscal **[Jurídico]** |
| Resultados esportivos publicados | Nome removido ou abreviado; posição mantida para não alterar a classificação de terceiros |
| Aceites | Mantidos como prova enquanto houver possibilidade de questionamento (prazo prescricional), sem os dados pessoais além do identificador |
| Auditoria | Mantida; `before/after` com dados pessoais são reduzidos aos campos alterados, sem valores |
| Backups | Expiram pelo ciclo normal (§12); restaurações reaplicam as anonimizações registradas antes de liberar o ambiente |

## 9. Retenção

Padrões propostos, configuráveis pelo organizador **para menos**, nunca para mais do que o máximo da plataforma sem
justificativa registrada:

| Dado | Padrão | Máximo sem justificativa |
|---|---|---|
| Documentos e respostas de saúde | 90 dias após o evento | 1 ano |
| Respostas `SENSITIVE` | 1 ano após o evento | 2 anos |
| Cadastro e histórico de inscrições | 5 anos após a última inscrição | 5 anos |
| Pedidos não pagos (expirados) | 90 dias, depois anonimizados | 1 ano |
| Dados financeiros | Prazo fiscal e contábil (referência inicial: 5 anos após o exercício) **[Jurídico]** | — |
| Logs de acesso | 6 meses (Marco Civil) | 1 ano |
| Auditoria de segurança | 12 meses em base quente, 5 anos em arquivo imutável | — |
| Exportações geradas | 24 h | — |
| Backups | 35 dias | — |

Um job diário aplica `retention_policies` e registra em auditoria o que anonimizou (contagens, nunca os dados).

## 10. Modelo de ameaças

Ameaças priorizadas por impacto × probabilidade, com o controle principal. STRIDE abreviado entre parênteses.

| # | Ameaça | Controle principal | Onde |
|---|---|---|---|
| T1 | Membro de uma organização acessa dados de outra trocando IDs (I, E) | Escopo pela rota + repositório com tenant + RLS + `404` | DATABASE §8, RBAC §9 |
| T2 | Membro com escopo restrito vê evento não autorizado (I) | Evento resolvido do recurso; filtros por escopo em listas | RBAC §2.1 |
| T3 | Funcionário legítimo exporta a base para uso indevido (I) | Exportação com MFA, colunas por permissão, sem saúde, arquivo com expiração, auditoria, alerta de volume | RBAC §5 |
| T4 | Conta de administrador tomada (S) | MFA obrigatório por permissão, proteção contra força bruta, alerta de novo dispositivo, sessões revogáveis | §7.2, API §3 |
| T5 | Pagamento confirmado sem dinheiro (webhook forjado) (S, T) | Assinatura sobre corpo bruto, consulta ao gateway, idempotência | API §8 |
| T6 | Manipulação de preço pelo cliente (T) | Preço só no servidor; contrato não tem campo de preço | API §4.1 |
| T7 | Overselling por concorrência ou abuso de reservas (D) | `UPDATE` condicional + `CHECK`; limites por IP e documento; reserva curta; desafio anti-robô | DATABASE §5, API §2.8 |
| T8 | Enumeração de inscrições, cupons ou atletas (I) | Tokens de 128 bits, códigos que não autorizam, busca de CPF só completa, cupom com limite e erro genérico | API §2.3, §2.8 |
| T9 | Sobrescrita de cadastro alheio pelo fluxo público (T) | Dados públicos não sobrescrevem participante existente | API §4.3 |
| T10 | Vazamento de dados de saúde (I) | Criptografia na aplicação, acesso por permissão com MFA, auditoria por leitura, sem listas nem exportação | §7 |
| T11 | Upload malicioso (arquivo com malware, HTML com script) (T, E) | MIME pelo conteúdo, antimalware, storage separado, download com `Content-Disposition: attachment` de outro domínio | §12 |
| T12 | XSS no painel por conteúdo do organizador ou atleta (T) | React escapando por padrão, descrição do evento em Markdown sanitizado no servidor, CSP sem `unsafe-inline` | §12 |
| T13 | CSRF em ações do painel (T) | Cookie `SameSite`, token double-submit, checagem de `Origin` | API §3.1 |
| T14 | Dependência comprometida (supply chain) (T, E) | Lockfile, versões fixas, revisão de atualizações, varredura de vulnerabilidades, SBOM, ações do CI fixadas por hash | §12.3 |
| T15 | Abuso do superadmin ou do operador de infraestrutura (I, E) | Modo suporte com justificativa e prazo, sem acesso direto ao banco de produção, acesso emergencial com dupla aprovação | RBAC §8.2, §12.4 |
| T16 | Indisponibilidade na abertura de inscrições (D) | Cache da página pública, limites, teste de carga, fila de entrada opcional | PRD RNF05 |
| T17 | Perda de dados (D) | PITR, backups cifrados e fora da região, teste de restauração | §12.5 |
| T18 | Repúdio de ações (R) | Auditoria somente-inserção com ator, IP, `requestId` | RBAC §10 |

## 11. Pagamentos e PCI DSS

- Cartão capturado por **campos hospedados ou SDK de tokenização do gateway** no navegador; a API recebe só o token.
  Meta: enquadramento no questionário PCI DSS mais simples aplicável (SAQ A ou A-EP, conforme a integração do gateway)
  **[confirmar com o gateway escolhido]**.
- A página de pagamento carrega o script do gateway apenas do domínio dele, com CSP que permite só essas origens, e
  monitora alterações de scripts nessa página (exigência do PCI DSS 4.0 para páginas de pagamento).
- Nenhum log, auditoria ou mensagem de erro registra token, PAN, CVV ou dados retornados pelo emissor além do
  necessário (últimos 4 dígitos e bandeira).
- Chaves do gateway por organização (quando houver subconta) ficam no secret manager, nunca no banco.

## 12. Controles técnicos

### 12.1. Aplicação

| Controle | Requisito |
|---|---|
| Validação de entrada | Zod `strict()` em toda rota; limites de tamanho por campo; normalização Unicode (NFC) de nomes |
| Consultas | Somente Prisma/consultas parametrizadas; SQL bruto apenas em migrações e repositórios revisados, sem concatenação |
| Saída | Projeções declaradas (RBAC §5); nunca serializar entidade inteira |
| Cabeçalhos | API §12; CSP com `nonce`, `frame-ancestors 'none'` no painel |
| Uploads | Limite de tamanho; tipos permitidos por finalidade; MIME por assinatura; antimalware antes de liberar; armazenamento em bucket privado com chave aleatória; download por URL assinada de 5 min em domínio separado (`files.…`) |
| SSRF | Nenhum recurso busca URL informada por usuário; chamadas externas só para hosts de uma lista fixa por integração |
| Erros | Problem Details sem detalhes internos; erro 500 devolve só `requestId` |
| Logs | Estruturados (JSON), com `requestId`, `organizationId`, `actorId`; **redação automática** de campos `email`, `phone`, `document*`, `password`, `token`, `answers`, `cardToken`; nada de corpo de requisição em log |
| Jobs | Recebem IDs, nunca dados pessoais no payload da fila |
| Feature flags e configurações de segurança | Mudanças auditadas |

### 12.2. Infraestrutura

| Controle | Requisito |
|---|---|
| Rede | Banco, Redis e workers em rede privada; só o balanceador é público; TLS 1.2+ (preferência 1.3) com HSTS |
| Banco | Usuários separados: `app_user` (sem `BYPASSRLS`, sem DDL), `app_worker`, `app_public`, `migrator` (só no pipeline); conexões com TLS |
| Segredos | Secret manager do provedor; rotação de credenciais do banco a cada 90 dias e após qualquer saída de pessoa com acesso |
| Ambientes | Produção isolada em conta/projeto próprio; **dados de produção nunca vão para desenvolvimento ou homologação** — seeds sintéticos; homologação usa gateway em sandbox |
| Contêineres | Imagens mínimas, usuário não root, sistema de arquivos somente leitura, varredura de imagem no CI |
| Hospedagem e transferência internacional **[Jurídico]** | Preferência por região Brasil para banco, storage e backups. Se algum suboperador processar fora do país, aplicar as cláusulas-padrão contratuais da ANPD (Resolução CD/ANPD nº 19/2024) e listá-lo em §2 |

### 12.3. Desenvolvimento seguro

| Etapa | Controle |
|---|---|
| Código | Revisão obrigatória por outra pessoa em `main`; mudanças em `auth`, `rbac`, `payments`, `privacy` exigem revisor designado (CODEOWNERS) |
| CI | Lint de segurança (regras para `eval`, SQL concatenado, `dangerouslySetInnerHTML`), SAST (CodeQL ou Semgrep), varredura de dependências (`osv-scanner`), varredura de segredos (`gitleaks`), testes de autorização (RBAC §11) |
| Dependências | Lockfile commitado, instalação com `--frozen-lockfile`, atualizações por bot com revisão, `npm` com scripts de instalação desabilitados exceto lista permitida |
| Artefatos | SBOM gerado por build; GitHub Actions fixadas por SHA; build reprodutível a partir do commit |
| Pré-lançamento | DAST (OWASP ZAP baseline) em homologação a cada release; **teste de intrusão externo** antes do primeiro evento pago e anualmente |
| Divulgação | `security.txt` e canal para relatos de vulnerabilidade, com resposta em até 5 dias úteis |

### 12.4. Acesso operacional à produção

- Nenhum desenvolvedor tem acesso de rotina ao banco de produção.
- Diagnóstico usa logs redigidos, métricas e o modo suporte (RBAC §8.2).
- **Acesso emergencial** (*break-glass*): credencial temporária liberada com aprovação de duas pessoas, sessão gravada,
  validade de até 4 h, revisão posterior registrada.
- Réplica de leitura para análises com **views mascaradas** (sem contato, documento, respostas).

### 12.5. Backup e recuperação

- PITR contínuo do PostgreSQL (RPO ≤ 15 min, PRD RNF06); snapshots diários cifrados, cópia em outra região dentro do
  país quando disponível; retenção de 35 dias.
- Storage de arquivos com versionamento e bloqueio de exclusão por 7 dias.
- **Teste de restauração trimestral** em ambiente isolado, com medição do RTO e reaplicação das anonimizações
  posteriores ao backup (§8.1) antes de qualquer uso.

## 13. Resposta a incidentes

### 13.1. Severidade

| Nível | Exemplos | Acionamento |
|---|---|---|
| **SEV1** | Vazamento confirmado de dados pessoais ou sensíveis; acesso cruzado entre organizações; pagamentos confirmados indevidamente em massa | Imediato, 24×7 |
| **SEV2** | Suspeita fundamentada de vazamento; conta administrativa comprometida; indisponibilidade na abertura de inscrições | Até 1 h |
| **SEV3** | Vulnerabilidade relatada sem exploração; falha de controle sem exposição | Próximo dia útil |

### 13.2. Fluxo

1. **Detectar e registrar**: alerta ou relato abre o incidente com responsável, linha do tempo e `requestId`s.
2. **Conter**: revogar sessões e credenciais, desativar a funcionalidade por feature flag, bloquear IPs; preservar
   evidências (logs e snapshots) antes de corrigir.
3. **Avaliar risco ao titular**: quais dados, quantos titulares, quais organizações, se havia criptografia, se há
   menores ou dados de saúde.
4. **Comunicar**:
   - Plataforma como **operadora**: avisar os organizadores afetados sem demora indevida, com as informações que eles
     precisam para cumprir as obrigações deles; meta interna de até 24 h após a confirmação.
   - Plataforma como **controladora**, e incidente que possa acarretar risco ou dano relevante: comunicar a ANPD e os
     titulares (art. 48) no prazo do Regulamento de Comunicação de Incidente de Segurança (Resolução CD/ANPD
     nº 15/2024: 3 dias úteis a partir do conhecimento) **[Jurídico: confirmar prazo e conteúdo vigentes]**.
5. **Erradicar e recuperar**, com correção revisada e testes de regressão.
6. **Pós-incidente** sem culpados em até 10 dias úteis: causa, o que funcionou, ações com dono e prazo. Registro de
   todos os incidentes mantido por no mínimo 5 anos, mesmo os não comunicados.

### 13.3. Detecção mínima no lançamento

| Sinal | Alerta |
|---|---|
| Negativas de autorização por usuário (RBAC §10) | > 50 em 5 min |
| Leituras de dados de saúde por usuário | > 30 em 1 h |
| Exportações | > 3 por usuário em 1 h, ou > 10.000 linhas |
| Falhas de login | Picos por IP e por conta; login de novo país em conta com permissão alta |
| Webhooks com assinatura inválida | > 10 em 10 min |
| Pagamento aprovado sem inscrição confirmada | Qualquer caso com mais de 5 min (API §7) |
| Mudança de conta de repasse | Sempre notifica proprietários |

## 14. Governança

| Item | Responsável | Frequência |
|---|---|---|
| Encarregado (DPO) da plataforma nomeado e publicado (art. 41) | Direção | Antes do lançamento |
| RIPD dos tratamentos de alto risco (saúde, menores, portal do atleta) | Encarregado + engenharia | Antes do lançamento e a cada mudança relevante |
| Revisão do inventário (§6) | Encarregado | A cada release com nova coleta; trimestral |
| Revisão de acessos administrativos da plataforma e da infraestrutura | Segurança | Trimestral |
| Treinamento de segurança e privacidade da equipe | Segurança | Na entrada e anual |
| Teste de intrusão | Externo | Antes do primeiro evento pago e anual |
| Teste de restauração | Engenharia | Trimestral |
| Simulado de incidente | Segurança + jurídico | Semestral |

## 15. Checklist de lançamento

Nenhum evento pago antes de todos os itens marcados:

- [ ] DPA, política de privacidade da plataforma, modelo de aviso do evento e termos revisados por advogado.
- [ ] Encarregado nomeado; canal de titulares funcionando de ponta a ponta.
- [ ] RIPD concluído para saúde, menores e portal do atleta.
- [ ] RLS habilitada e forçada em todas as tabelas de tenant (teste de CI verde).
- [ ] Teste de acesso cruzado verde em todos os endpoints; matriz RBAC verde.
- [ ] MFA obrigatório ativo para permissões de alta sensibilidade.
- [ ] Criptografia na aplicação de documentos e respostas de saúde, com chave no KMS.
- [ ] Redação de logs verificada (teste que procura e-mail, CPF e telefone nos logs dos testes de integração).
- [ ] Webhooks com assinatura validada; reprocessamento testado.
- [ ] Teste de carga da abertura de inscrições sem overselling.
- [ ] Backups com restauração testada.
- [ ] Teste de intrusão sem achados críticos ou altos em aberto.
- [ ] Alertas da §13.3 ativos e com destinatário.
- [ ] Suboperadores listados e contratos assinados.

## 16. Impacto no schema

Incluído em `schema.prisma` nesta versão:

- `organizations`: `privacy_contact_name`, `privacy_contact_email` (encarregado do organizador, exibido no aviso do
  evento), `dpa_version` e `dpa_accepted_at` (versão do DPA da plataforma aceita, §2), `data_key_ciphertext` (DEK cifrada pelo KMS, §7.1).
- `participants.document_hash_key_version` e `organizations.document_hash_key_version` (rotação do HMAC, §7.1).
- `security_incidents`: registro de incidentes (§13.2), tabela de plataforma.
