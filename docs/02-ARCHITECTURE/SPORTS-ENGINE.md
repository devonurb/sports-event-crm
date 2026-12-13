# Motor de Modalidades, Divisões e Categorias

**Versão:** 0.1 (rascunho) · Relacionado: [PRD §5.3](../01-PRODUCT/PRD.md), [DATABASE §4](../03-DATABASE/DATABASE.md)

## 1. Objetivo

Permitir que **qualquer** esporte seja configurado pelo organizador, sem código novo por modalidade, e que:

- o atleta veja apenas o que pode comprar;
- o servidor recuse qualquer inscrição inelegível, mesmo que a requisição seja forjada;
- mudar uma regra depois não altere silenciosamente inscrições já feitas;
- resultados possam ser classificados por grupos diferentes daqueles que foram vendidos.

Fora do objetivo: codificar tabelas oficiais de federações. Tabelas de peso, idade ou graduação entram como **modelos
editáveis**, nunca como regras fixas.

## 2. A distinção central: o que se vende × como se classifica

O documento de arquitetura tratava "categoria" como uma coisa só. Na prática existem duas, e misturá-las é a causa mais
comum de sistemas de inscrição que não servem para todos os esportes.

**[Decisão]** O motor separa:

| Conceito | Pergunta que responde | Consome vaga? | Tem preço? | Quem escolhe |
|---|---|---|---|---|
| **Divisão** | "O que estou comprando?" | Sim | Sim (lotes) | Atleta |
| **Categoria de inscrição** (`kind = ENTRY`) | "Em qual chave/peso/faixa vou competir?" | Opcional (capacidade própria) | Opcional (sobrescreve) | Atleta, entre as elegíveis |
| **Categoria de classificação** (`kind = CLASSIFICATION`) | "Em qual grupo meu resultado é ranqueado?" | Não | Não | Sistema, automaticamente |

Exemplos:

| Esporte | Divisão (vende) | Categoria de inscrição | Categoria de classificação |
|---|---|---|---|
| Corrida de rua | 10 km | — | M 30-34, F 35-39, PCD... (calculada) |
| Jiu-jitsu | Adulto Faixa Azul | Peso Leve, Peso Médio... | — (a própria chave é a classificação) |
| Jiu-jitsu | Absoluto Adulto Azul | — | — |
| Triathlon | Olímpico Individual | — | Faixas etárias (calculada) |
| Triathlon | Revezamento | Misto, Masculino, Feminino (por composição) | — |
| Futsal | Sub-17 Masculino | — | — |

Um atleta pode estar em várias categorias de classificação ao mesmo tempo (ex.: "M 40-44" e "Geral Masculino" e
"Morador da cidade"); `classification_group` garante no máximo uma por grupo.

## 3. Modelo conceitual

```
Sport (catálogo da plataforma)
 └── SportTemplate (modelos de estrutura, editáveis)

Event
 ├── FormField[]                  campos personalizados (escopo evento ou divisão)
 └── Division[]                   o que se vende
      ├── entryType: INDIVIDUAL | TEAM
      ├── ageReference            como calcular a idade
      ├── eligibility: Rule       regra para o participante (ou cada membro)
      ├── team: { minMembers, maxMembers, teamRule }
      ├── capacity, Batch[]       vagas e preço
      └── Category[]
           ├── kind: ENTRY | CLASSIFICATION
           ├── classificationGroup (só CLASSIFICATION)
           └── CategoryVersion[]  imutáveis: { eligibility, priceOverride, capacity }
```

## 4. Campos disponíveis para as regras

Uma regra só pode ler **fatos** do participante. Fatos vêm de três fontes, sempre resolvidos no servidor:

| Fonte | Exemplos de chave | Observação |
|---|---|---|
| Cadastro do participante | `birthDate`, `sportSex`, `nationality`, `isPcd` | `sportSex` é a divisão esportiva declarada segundo o regulamento (valores configuráveis por evento; padrão `M`, `F`). |
| Derivados | `age`, `ageGroupStart` | Calculados com `ageReference`. |
| Campos personalizados | `field.belt`, `field.weightKg`, `field.federationId`, `field.city` | Somente campos com `usableInRules = true`. |

Campos de classe `HEALTH` **não** podem ser usados em regras de elegibilidade no MVP (evita que a decisão de
elegibilidade exponha dado de saúde a quem vê a categoria). Exceção futura: "categoria PCD" usa `isPcd`, que é um
campo de cadastro com finalidade própria.

### 4.1. Data de referência da idade

| `ageReference` | Idade calculada em | Uso típico |
|---|---|---|
| `EVENT_DATE` | data do evento | corrida de rua, padrão |
| `YEAR_END` | 31/12 do ano do evento | atletismo, natação, jiu-jitsu ("idade que completa no ano") |
| `FIXED_DATE` | data informada | regulamentos específicos |

O cálculo é feito no fuso do evento com datas civis (sem horário), para não errar a idade de quem nasceu no próprio dia.

## 5. Linguagem de regras

**[Decisão]** Regras são JSON declarativo com um conjunto **fechado** de operadores, validado por schema (Zod
compartilhado entre frontend e backend). Não há `eval`, expressões em string nem código do organizador.

Motivos: segurança (nenhuma execução arbitrária), explicabilidade (o motor diz *por que* recusou) e edição visual
(a interface monta a árvore).

### 5.1. Gramática

```ts
type Rule =
  | { all: Rule[] }                                     // E
  | { any: Rule[] }                                     // OU
  | { not: Rule }
  | { fact: FactKey; op: 'eq' | 'neq'; value: Scalar }
  | { fact: FactKey; op: 'in' | 'nin'; value: Scalar[] }
  | { fact: FactKey; op: 'gte' | 'gt' | 'lte' | 'lt'; value: number }
  | { fact: FactKey; op: 'between'; value: [number, number] }   // inclusivo nos dois lados
  | { fact: FactKey; op: 'exists' };

type TeamRule =
  | Rule                                                // aplicada ao agregado da equipe
  | { count: Rule; op: 'gte' | 'lte' | 'eq'; value: number }    // quantos membros satisfazem
  | { sum: FactKey; op: 'gte' | 'lte' | 'between'; value: number | [number, number] }
  | { distinct: FactKey; op: 'eq' | 'lte'; value: number };     // ex.: todos do mesmo clube
```

Limites: profundidade ≤ 6, ≤ 50 nós por regra, listas `in` ≤ 200 itens.

`between` é inclusivo; faixas etárias são escritas como `[30, 34]`, e pesos como limites superiores
(`{ "fact": "field.weightKg", "op": "lte", "value": 76.0 }`) combinados com o limite da categoria anterior,
para não haver buracos nem sobreposição por arredondamento.

### 5.2. Avaliação

```ts
evaluate(rule, facts) → { ok: boolean; reasons: Reason[] }
```

- Fato ausente → a comparação é **falsa** com motivo `MISSING_FACT` (nunca verdadeira por omissão).
- `reasons` traz cada folha que falhou, com texto amigável gerado a partir do rótulo do campo:
  "Idade em 31/12/2027 deve estar entre 30 e 34 (você terá 35)".
- Função pura, sem I/O; mesma implementação no frontend (para filtrar opções) e no backend (para decidir).
  O backend é a única autoridade.

### 5.3. Validação ao salvar

Ao salvar a estrutura de uma divisão, o motor verifica e avisa (bloqueia quando indicado):

| Verificação | Severidade |
|---|---|
| Regra referencia campo inexistente ou não utilizável em regras | Bloqueia |
| Regra referencia campo de saúde | Bloqueia |
| Categorias de classificação do mesmo grupo se sobrepõem (algum perfil cai em duas) | Bloqueia |
| Categorias de classificação do mesmo grupo têm buracos (algum perfil elegível à divisão não cai em nenhuma) | Avisa |
| Categoria de inscrição inalcançável (nenhum perfil elegível à divisão a satisfaz) | Avisa |
| Soma das capacidades das categorias > capacidade da divisão | Avisa |

Sobreposição e buracos são verificados por amostragem dos domínios dos fatos usados (idades 0-100, cada valor de cada
lista, limites de cada faixa numérica ± ε), suficiente para regras desta gramática.

## 6. Atribuição de categorias

### 6.1. Categorias de inscrição (`ENTRY`)

1. Frontend chama `GET /divisions/:id/options` com os fatos do participante; recebe categorias com
   `{ eligible, reasons, available }`.
2. Atleta escolhe uma.
3. No `POST /orders`, o servidor **reavalia** a regra da versão vigente com os fatos persistidos, reserva a vaga da
   categoria (se tiver capacidade própria) e da divisão na mesma transação, e grava em `registration_categories` a
   versão usada.

Se a divisão tem categorias `ENTRY`, escolher uma é obrigatório.

### 6.2. Categorias de classificação (`CLASSIFICATION`)

Atribuídas pelo servidor quando a inscrição é confirmada e recalculadas, com histórico, quando:

- o organizador publica nova versão das categorias **e** escolhe "reclassificar inscritos" (ação explícita, auditada,
  com prévia de quantos mudam);
- o atendimento corrige um fato do participante (ex.: data de nascimento).

Fora desses casos a atribuição não muda: é a "fotografia" exigida pelo documento de arquitetura.

## 7. Versionamento (fotografia das regras)

- `categories` guarda identidade e nome; `category_versions` guarda `eligibility`, `price_override_cents`,
  `capacity` e é **imutável**.
- Editar uma categoria **sem** inscrições ativas atualiza a versão em rascunho; **com** inscrições, cria nova versão.
- `registration_categories.category_version_id` aponta a versão aplicada; `registrations.facts_snapshot` (JSONB)
  guarda os fatos usados na decisão (idade calculada, sexo esportivo, campos usados). Assim é possível responder
  "por que este atleta está nesta categoria?" anos depois, mesmo que o cadastro mude.
- A mesma regra vale para a divisão: `division_versions` com `eligibility`, `team_config`, `age_reference`.

## 8. Equipes

Divisão com `entryType = TEAM` define:

```json
{
  "minMembers": 4,
  "maxMembers": 6,
  "memberRule": { "fact": "age", "op": "gte", "value": 16 },
  "teamRule": {
    "all": [
      { "count": { "fact": "sportSex", "op": "eq", "value": "F" }, "op": "gte", "value": 2 },
      { "sum": "age", "op": "gte", "value": 160 }
    ]
  },
  "staffRoles": ["TECNICO", "AUXILIAR"],
  "membersDeadline": "2027-05-01T23:59:00-03:00"
}
```

- `memberRule` vale para cada atleta; `teamRule` para o conjunto.
- A equipe pode ser paga com o número mínimo de membros e completada até `membersDeadline`. As regras são reavaliadas
  a cada alteração de membros; se ficar inválida, a inscrição recebe pendência visível ao capitão e ao organizador
  (não é cancelada automaticamente).
- Comissão técnica (`staffRoles`) é registrada em `registration_holders` com `role` próprio e não conta para
  `minMembers`/`maxMembers` nem para as regras.
- Substituições após o prazo exigem ação do organizador e ficam no histórico.

## 9. Modelos por modalidade

Modelos são JSON versionados no pacote `packages/sport-configurations`, carregados no catálogo `sport_templates`.
Aplicar um modelo **copia** a estrutura para o evento; depois disso não há ligação com o modelo.

### 9.1. Corrida de rua — 5 km / 10 km com faixas etárias

```json
{
  "sport": "road-running",
  "divisions": [
    {
      "name": "10 km",
      "entryType": "INDIVIDUAL",
      "ageReference": "EVENT_DATE",
      "eligibility": { "fact": "age", "op": "gte", "value": 16 },
      "categories": [
        { "kind": "CLASSIFICATION", "group": "geral", "name": "Geral Masculino",
          "eligibility": { "fact": "sportSex", "op": "eq", "value": "M" } },
        { "kind": "CLASSIFICATION", "group": "geral", "name": "Geral Feminino",
          "eligibility": { "fact": "sportSex", "op": "eq", "value": "F" } },
        { "kind": "CLASSIFICATION", "group": "faixa", "name": "M 16-19",
          "eligibility": { "all": [ { "fact": "sportSex", "op": "eq", "value": "M" },
                                    { "fact": "age", "op": "between", "value": [16, 19] } ] } }
      ],
      "generators": [
        { "type": "ageBands", "group": "faixa", "from": 20, "to": 79, "step": 5,
          "sexes": ["M", "F"], "openEndedFrom": 80 }
      ]
    }
  ]
}
```

`generators` expande faixas repetitivas na aplicação do modelo; o evento recebe categorias concretas.

### 9.2. Jiu-jitsu — divisão por faixa e idade, categoria de inscrição por peso

```json
{
  "sport": "jiu-jitsu",
  "formFields": [
    { "key": "belt", "type": "select", "label": "Faixa", "usableInRules": true,
      "options": ["branca", "azul", "roxa", "marrom", "preta"] },
    { "key": "weightKg", "type": "decimal", "label": "Peso (kg, com kimono)", "usableInRules": true },
    { "key": "academy", "type": "text", "label": "Academia" }
  ],
  "divisions": [
    {
      "name": "Adulto Masculino Faixa Azul",
      "ageReference": "YEAR_END",
      "eligibility": { "all": [
        { "fact": "sportSex", "op": "eq", "value": "M" },
        { "fact": "age", "op": "between", "value": [18, 29] },
        { "fact": "field.belt", "op": "eq", "value": "azul" } ] },
      "categories": [
        { "kind": "ENTRY", "name": "Pena", "eligibility": { "fact": "field.weightKg", "op": "lte", "value": 70.0 } },
        { "kind": "ENTRY", "name": "Leve", "eligibility": { "all": [
            { "fact": "field.weightKg", "op": "gt", "value": 70.0 },
            { "fact": "field.weightKg", "op": "lte", "value": 76.0 } ] } }
      ]
    },
    { "name": "Absoluto Masculino Faixa Azul", "eligibility": "…", "categories": [] }
  ],
  "registrationRules": { "allowSameParticipantInDivisions": [["Adulto Masculino Faixa Azul", "Absoluto Masculino Faixa Azul"]] }
}
```

O peso declarado na inscrição é um fato; a pesagem oficial no dia é um dado operacional (`checkins`), e uma
desclassificação por peso é registrada nos resultados, não reescreve a inscrição.

### 9.3. Futsal — equipe

Divisão `TEAM` "Sub-17 Masculino" com `minMembers: 8`, `maxMembers: 14`, `memberRule` de idade com
`ageReference: YEAR_END` e `sportSex = M`, `staffRoles: ["TECNICO", "PREPARADOR", "MASSAGISTA"]` e campo
personalizado `position` (não usado em regras).

### 9.4. Triathlon — distâncias e revezamento

Divisões "Sprint", "Olímpico", "Meio Ironman" individuais com faixas etárias por gerador (`YEAR_END`), e divisão
`TEAM` "Revezamento" com `minMembers = maxMembers = 3`, categorias `ENTRY` "Misto" (`teamRule` com
`count sportSex=F ≥ 1` e `count sportSex=M ≥ 1`), "Masculino" e "Feminino".

> Para categorias de equipe, a regra da categoria é uma `TeamRule`; o motor aceita `TeamRule` em categorias somente
> quando a divisão é `TEAM`.

## 10. Interface do organizador

1. Escolher modalidade → oferecer modelos → aplicar ou começar vazio.
2. Editor de divisão em três abas: **Quem pode** (construtor visual de regras), **Categorias** (tabela com geradores
   de faixas), **Vagas e preço** (capacidade e lotes).
3. Painel de verificação (§5.3) sempre visível com avisos/bloqueios.
4. "Testar perfil" (RF22): formulário de fatos → lista de divisões e categorias com ✓/✗ e motivos.

## 11. Testes obrigatórios do motor

- Tabela de casos por operador, incluindo limites (`between` nos extremos, `lte`/`gt` em pesos decimais).
- Idade: nascidos em 29/02, aniversário no dia do evento, `YEAR_END` × `EVENT_DATE`, fuso do evento.
- Fato ausente nunca resulta em elegível.
- Propriedade (property-based, fast-check): para categorias de classificação geradas por `ageBands`, todo perfil
  elegível à divisão cai em **exatamente uma** categoria do grupo.
- Regras de equipe: `count`, `sum`, `distinct` com membros incompletos.
- Avaliação idêntica no frontend e no backend (mesmo pacote, mesmos testes).
- Inscrição forjada para categoria inelegível retorna `422` com os motivos.
