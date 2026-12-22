# ADR-0026: Asaas como gateway de pagamento

- **Situação:** Aceita
- **Data:** 2026-12-22
- **Referência:** PRD Q1, RF42–RF47; API §4.2, §8; SECURITY-LGPD §11; roadmap S4-09, S6

## Contexto

O S6 (Pix e cartão de ponta a ponta) depende do gateway. Os candidatos do PRD eram Pagar.me, Asaas, Mercado Pago e
Stripe BR. A escolha afeta autenticidade dos webhooks, captura de cartão (PCI), split de repasse e prazo de liquidação.

## Decisão

Usar o **Asaas**, atrás da interface `PaymentProvider` do S6-01 (o adaptador falso continua sendo o dos testes).
Identificador gravado em `payments.provider` e `payment_provider_events.provider`: `asaas`.

Consequências de desenho que já ficam definidas (itens marcados **[confirmar no sandbox]** foram escritos sem acesso à
documentação oficial nesta sessão e são verificados no início do S6):

- **Webhook sem assinatura HMAC.** O Asaas envia um token fixo, configurado por nós, no cabeçalho
  `asaas-access-token` **[confirmar no sandbox]**. Pela regra da API §8 para provedor sem assinatura: o token é
  comparado em tempo constante (inválido → `401`, nada gravado), o evento é gravado em `payment_provider_events` pelo
  `id` do evento (idempotência) e tratado como **aviso**: o job sempre busca o pagamento na API do Asaas antes de mudar
  qualquer estado (PRD RF43). O token fica no secret manager e é rotacionável.
- **Fila de webhooks pausa após falhas seguidas** no Asaas **[confirmar no sandbox: limite]**. Por isso a resposta é
  `200` rápido (API §8) e o alerta de "webhook parado" do S10 considera também a fila pausada do lado do Asaas.
- **Cartão pela fatura hospedada do Asaas.** Até onde se sabe, a tokenização de cartão do Asaas é feita pela API, a
  partir do servidor, e não há SDK de navegador **[confirmar no sandbox]**. Receber número de cartão no nosso servidor
  nos tiraria do SAQ A. Decisão: cartão é pago na página de cobrança do Asaas (`invoiceUrl`), no domínio dele; nossa
  API nunca recebe PAN nem CVV. Pix é exibido na nossa página (QR Code e copia-e-cola da cobrança, com vencimento
  ligado ao prazo de reserva do pedido).
- **Split de repasse disponível** por `walletId`, com valor fixo ou percentual, e subcontas criadas pela API. O
  recebedor do split precisa ter conta Asaas **[confirmar no sandbox]**. Se vamos intermediar ou usar split/subconta é a
  PRD Q2 (S5-12, jurídico); o ledger (ADR-0008) funciona nos dois modelos.
- **Reembolso e chargeback:** estorno total ou parcial pela API e eventos de chargeback no webhook **[confirmar no
  sandbox: estorno parcial de Pix]**. Atendem S7-01 e S7-06.
- **Ambientes:** sandbox e produção em URLs separadas da API v3, com a chave no cabeçalho `access_token`
  **[confirmar no sandbox]**. A chave do sandbox entra como segredo do ambiente (nunca no repositório); a de produção,
  no secret manager.

## Consequências

- Antes do S6: a conta sandbox precisa existir e a sessão de desenvolvimento precisa alcançar a API e a documentação
  do Asaas (rede liberada para esses hosts e a chave salva como segredo do ambiente).
- SECURITY-LGPD §11: o enquadramento PCI almejado passa a ser SAQ A (cartão só na página do Asaas); a CSP da nossa
  página de pagamento não precisa carregar script do gateway.
- O Asaas entra na lista pública de suboperadores (SECURITY-LGPD §2) como gateway, Brasil.
- Trocar de gateway depois custa um novo adaptador e a migração das cobranças abertas; o restante (ledger, máquina de
  estados, webhooks idempotentes) não muda.
