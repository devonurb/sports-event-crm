import { describe, expect, it } from 'vitest';
import { escapeHtml, renderEmail, UnknownTemplateError } from './templates.js';

const token = 'A'.repeat(43);

describe('modelos de e-mail', () => {
  it('link de verificação com o token no fragmento', () => {
    const mail = renderEmail({
      template: 'email_verification',
      data: { firstName: 'Ana' },
      secrets: { token },
      webBaseUrl: 'https://painel.example',
    });
    expect(mail.subject).toBe('Confirme seu e-mail');
    expect(mail.text).toContain(`https://painel.example/verificar-email#token=${token}`);
    expect(mail.html).toContain(`href="https://painel.example/verificar-email#token=${token}"`);
    expect(mail.text).toContain('Olá, Ana.');
  });

  it('escapa dados no HTML', () => {
    const mail = renderEmail({
      template: 'password_changed',
      data: { firstName: '<script>alert(1)</script>' },
      secrets: {},
      webBaseUrl: 'https://painel.example',
    });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
  });

  it('recusa token ausente ou com caracteres estranhos e modelo desconhecido', () => {
    const base = { data: {}, webBaseUrl: 'https://x' };
    expect(() => renderEmail({ ...base, template: 'password_reset', secrets: {} })).toThrow(/token/);
    expect(() =>
      renderEmail({ ...base, template: 'password_reset', secrets: { token: 'a"><b>'.repeat(5) } }),
    ).toThrow(/token/);
    expect(() => renderEmail({ ...base, template: 'nada', secrets: {} })).toThrow(UnknownTemplateError);
  });
});

describe('convite de organização', () => {
  it('leva o token no fragmento e escapa os dados', () => {
    const token = `0190a000-0000-7000-8000-000000000001.${'a'.repeat(43)}`;
    const email = renderEmail({
      template: 'organization_invitation',
      data: {
        organizationName: 'Corridas <Cerrado>',
        inviterName: 'Ana',
        roleName: 'Atendimento',
        expiresAt: '2026-12-21T12:00:00.000Z',
      },
      secrets: { token },
      webBaseUrl: 'https://app.example.com',
    });
    expect(email.subject).toBe('Convite para a equipe de Corridas <Cerrado>');
    expect(email.text).toContain(`https://app.example.com/convite#token=${token}`);
    expect(email.text).toContain('21 de dezembro de 2026');
    expect(email.html).toContain('Corridas &lt;Cerrado&gt;');
    expect(email.html).not.toContain('<Cerrado>');
  });

  it('recusa token malformado', () => {
    expect(() =>
      renderEmail({
        template: 'organization_invitation',
        data: {},
        secrets: { token: 'x.y' },
        webBaseUrl: 'https://a.b',
      }),
    ).toThrow();
  });
  const orderData = {
    firstName: 'Maria',
    eventName: 'Corrida <da Cidade>',
    eventStartsAt: '2027-05-16T10:00:00.000Z',
    eventTimezone: 'America/Sao_Paulo',
    total: '16200',
    expiresAt: '2027-03-10T13:30:00.000Z',
    items: JSON.stringify([
      { code: 'CDC27-004821', division: '10 km', participant: 'Maria S.', team: null },
      { code: 'CDC27-004822', division: '5 km', participant: 'Lucas S.', team: null },
    ]),
  };
  const orderToken = 'q'.repeat(22);

  it('pedido criado: itens, total, prazo da reserva e link com o token no fragmento', () => {
    const email = renderEmail({
      template: 'order_created',
      data: orderData,
      secrets: { orderToken },
      webBaseUrl: 'https://app.example.com',
    });
    expect(email.subject).toBe('Pedido recebido: Corrida <da Cidade>');
    expect(email.text).toContain('R$\u00a0162,00');
    expect(email.text).toContain('CDC27-004821 · 10 km · Maria S.');
    expect(email.text).toContain('10 de março de 2027 às 10:30');
    expect(email.text).toContain(`https://app.example.com/pedido#token=${orderToken}`);
    expect(email.html).toContain('Corrida &lt;da Cidade&gt;');
    expect(email.qrCodes).toBeUndefined();
  });

  it('inscrição confirmada: um QR por inscrição, com o token só no anexo', () => {
    const checkinToken = 'c'.repeat(22);
    const email = renderEmail({
      template: 'registration_confirmed',
      data: orderData,
      secrets: {
        orderToken,
        checkins: JSON.stringify([
          { code: 'CDC27-004821', token: checkinToken },
          { code: 'CDC27-004822', token: 'bad token' },
        ]),
      },
      webBaseUrl: 'https://app.example.com',
    });
    expect(email.subject).toBe('Inscrição confirmada: Corrida <da Cidade>');
    expect(email.qrCodes).toEqual([
      { cid: 'qr-0@crm', content: checkinToken, label: 'CDC27-004821 · 10 km · Maria S.' },
    ]);
    expect(email.html).toContain('src="cid:qr-0@crm"');
    expect(email.html).not.toContain(checkinToken);
    expect(email.text).not.toContain(checkinToken);
  });
});
