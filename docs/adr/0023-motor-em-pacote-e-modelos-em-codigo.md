# ADR-0023: Motor de modalidades em pacote próprio e modelos servidos do código

- **Situação:** Aceita
- **Data:** 2026-12-20
- **Referência:** SPORTS-ENGINE §4–§9; `packages/sport-engine`, `packages/sport-configurations`

## Contexto

As regras de elegibilidade são avaliadas em quatro lugares: na API (ao salvar a estrutura e, no S5, ao inscrever), no
"testar perfil", na página pública (S4) e no navegador (editor de regras e prévia). Os modelos de estrutura (corrida de
rua, jiu-jitsu, ...) mudam com o código: um modelo novo vem com testes, não com um cadastro.

## Decisão

- O motor (gramática Zod de `Rule`/`TeamRule`, `evaluate` com motivos, idade civil, verificações de estrutura,
  geradores) é o pacote `@crm/sport-engine`, sem dependência de banco, de Nest ou de React. API e web usam o mesmo
  código; a API decide.
- Os modelos ficam em `@crm/sport-configurations`, validados na carga (um modelo inválido quebra o build e os testes,
  nunca a criação de um evento). Cada modelo tem `key` e `version`; o evento guarda `templateKey` (`chave@versão`)
  só como registro. Aplicar um modelo **copia** a estrutura para o evento: depois não há ligação com o modelo.
- A tabela `sports` é semeada pela migração com ids fixos (os mesmos de `SPORTS` no código); o papel da aplicação não
  grava em `sports` nem em `sport_templates`. `sport_templates` fica sem uso até existirem modelos por organização.
- Toda gravação de divisão, categoria ou campo passa por `verifyDivision` dentro da transação: problema que bloqueia
  desfaz a transação e volta como `422` com a lista de problemas.

## Consequências

Uma única implementação das regras, testada por propriedade (fast-check), vale para servidor e interface. Mudar um
modelo é mudar código e versão; eventos já criados não mudam. Modelos por organização (PRD, fase 2) vão exigir ler
`sport_templates` além do código.
