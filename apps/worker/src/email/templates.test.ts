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
