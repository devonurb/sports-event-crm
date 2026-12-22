# ADR-0028: A plataforma recebe os pagamentos e repassa ao organizador em 2 dias úteis

- **Situação:** Aceita (decisão do responsável pelo produto, 2026-12-22); validação jurídica pendente, ver "Riscos"
- **Data:** 2026-12-22
- **Referência:** PRD Q2; ADR-0008 (ledger de custódia); ADR-0026 (Asaas); DATABASE §7; S5-12

## Contexto

PRD Q2 deixava em aberto se a plataforma é intermediadora (recebe e repassa) ou se o organizador recebe direto numa
subconta, com split no momento do pagamento. O ledger (ADR-0008) já foi desenhado para custódia: `gateway_receivable`,
`gateway_settled`, `platform_fee`, `organizer_payable`.

## Decisão

- **A plataforma é a recebedora.** Toda cobrança é emitida na conta Asaas da plataforma, em nome dela. O organizador não
  recebe split na hora do pagamento.
- **Repasse em 2 dias úteis.** O valor líquido do organizador (preço pago − taxa da plataforma − tarifa do gateway,
  quando repassada) fica em `organizer_payable` e é transferido para a conta bancária ou carteira Asaas do organizador
  no 2º dia útil depois de o dinheiro ficar **disponível** na conta da plataforma. Dias úteis seguem o calendário
  bancário nacional (feriados nacionais; feriados locais não contam).
  - Pix: disponível no mesmo dia do pagamento → repasse em D+2 úteis do pagamento.
  - Cartão: o Asaas libera o valor da venda à vista em cerca de 30 dias **[confirmar no sandbox]**. O repasse conta a
    partir dessa liberação. Pagar o organizador em D+2 do pagamento com cartão significaria a plataforma adiantar
    dinheiro que ainda não recebeu (risco de crédito e de chargeback); se isso for desejado, entra como antecipação,
    decisão separada.
  - Boleto, se entrar: a partir da compensação.
- **Repasse agrupado:** um lote por organizador por dia, com os pagamentos que completaram o prazo (`payouts`,
  `payout_items`), feito pela API de transferências do Asaas, com idempotência por lote. Cada repasse gera lançamento
  `organizer_payable → gateway_settled` no ledger.
- **Reembolsos e chargebacks:** antes do repasse, saem do valor a pagar. Depois do repasse, viram saldo devedor do
  organizador, descontado dos próximos repasses; o que não for compensado fica em `chargeback_loss` e é cobrado à parte.
- **Dados do organizador:** conta de recebimento (titularidade igual ao documento da organização) é cadastrada no
  painel com MFA e só passa a valer depois de 48 h ou de confirmação por e-mail, contra troca maliciosa de conta.

## Consequências

- O S6 implementa cobrança na conta da plataforma (sem `split`), o cálculo de disponibilidade por meio de pagamento, o
  job diário de repasse e a tela de repasses no painel (`payouts.manage`, `finance.read_org`).
- A conciliação diária compara o ledger com o extrato do Asaas; divergência bloqueia o lote do dia.
- A plataforma passa a guardar dinheiro de terceiros: o saldo em custódia aparece no painel financeiro da plataforma e
  precisa fechar com o extrato.

## Riscos — levar ao jurídico/contador antes de cobrar o primeiro evento pago

1. **Regulação de pagamentos:** receber e repassar recursos de terceiros pode enquadrar a plataforma como subcredenciadora
   ou instituição de pagamento (Lei 12.865/2013 e normas do Banco Central). Confirmar o enquadramento e os limites de
   volume que dispensam autorização; o modelo de subconta com split (organizador recebe direto) evita boa parte disso.
2. **Tributos:** se a plataforma é a vendedora perante o atleta, a receita bruta pode ser tributada nela inteira, e não só
   a taxa. Definir com o contador como emitir nota (intermediação × venda) e o regime.
3. **Contrato com o organizador:** termos de repasse, prazos, compensação de reembolso e chargeback, e responsabilidade
   pelo evento perante o consumidor (CDC).
4. **Termos do Asaas:** confirmar que a conta da plataforma pode receber por terceiros nesse arranjo.

Se o jurídico vetar o modelo, a troca para subconta com split (ADR-0026) afeta só a emissão da cobrança e o repasse; o
ledger e o restante do fluxo continuam valendo.
