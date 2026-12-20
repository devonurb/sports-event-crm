# ADR-0024: Versões imutáveis de divisão e categoria, editadas no lugar até a primeira inscrição

- **Situação:** Aceita
- **Data:** 2026-12-20
- **Referência:** SPORTS-ENGINE §7; DATABASE (`division_versions`, `category_versions`); migração `20261220000000_events`

## Contexto

Uma inscrição precisa continuar provando sob qual regra foi aceita, mesmo que o organizador mude a regra depois. Criar
uma versão a cada clique no editor, porém, enche o histórico de versões que ninguém usou.

## Decisão

- Regra, configuração de equipe e referência de idade vivem na versão (`division_versions`); regra e vagas da
  categoria, em `category_versions`. Nome, ordem e vagas da divisão ficam na própria divisão.
- Enquanto nenhuma inscrição aponta para a versão atual, a edição é feita nela. Depois da primeira inscrição, salvar
  cria a versão seguinte e move `current_version_id`; as inscrições antigas ficam na versão delas.
- O banco garante: gatilhos `BEFORE UPDATE OR DELETE` recusam alterar uma versão referenciada por `registrations` ou
  `registration_categories`.
- O grupo de classificação é da categoria, não da versão: não muda se qualquer versão da categoria já foi usada.
  Divisão ou categoria com inscrições não é arquivada.
- A `version` da divisão, da categoria e do campo (ETag, `If-Match`) é outra coisa: conta toda edição, para
  concorrência otimista.

## Consequências

O histórico de versões só cresce quando há inscrições a proteger. Quem lê uma inscrição sabe exatamente a regra que a
aceitou. Reclassificar inscrições antigas na regra nova é uma ação explícita (S6, troca de categoria), nunca efeito
colateral de editar.
