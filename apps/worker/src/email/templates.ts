/**
 * Modelos dos e-mails da plataforma. Texto e HTML gerados aqui; todo valor dinâmico passa por `escapeHtml`.
 * Tokens vão no fragmento (`#token=`): o fragmento não é enviado ao servidor, então não aparece em log de
 * acesso nem em cabeçalho Referer.
 */
export type TemplateName =
  'email_verification' | 'password_reset' | 'account_exists' | 'password_changed' | 'organization_invitation';

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export interface RenderInput {
  template: string;
  data: Record<string, unknown>;
  secrets: Record<string, string>;
  webBaseUrl: string;
}

export class UnknownTemplateError extends Error {}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function layout(subject: string, paragraphs: string[], action?: { label: string; url: string }) {
  const text = [
    ...paragraphs,
    ...(action ? [`${action.label}: ${action.url}`] : []),
    '',
    '— Sports Event CRM',
  ].join('\n\n');
  const html = `<!doctype html><html lang="pt-BR"><body style="font-family:Arial,sans-serif;line-height:1.5;color:#1a1a1a">
${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n')}
${action ? `<p><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#fff;text-decoration:none;border-radius:6px">${escapeHtml(action.label)}</a></p><p style="font-size:12px;color:#555">Se o botão não funcionar, copie e cole no navegador: ${escapeHtml(action.url)}</p>` : ''}
<p style="font-size:12px;color:#555">— Sports Event CRM</p>
</body></html>`;
  return { subject, text, html };
}

/** Token de conta (`base64url`) ou de convite (`<uuid da organização>.<base64url>`). */
const TOKEN_FORMAT = /^(?:[0-9a-f-]{36}\.)?[A-Za-z0-9_-]{20,200}$/;

const dateFmt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeZone: 'America/Sao_Paulo' });

function link(base: string, path: string, token: string | undefined): string {
  if (!token || !TOKEN_FORMAT.test(token)) throw new Error('token ausente ou inválido no e-mail');
  return `${base}${path}#token=${token}`;
}

export function renderEmail({ template, data, secrets, webBaseUrl }: RenderInput): RenderedEmail {
  const hello = str(data.firstName) ? `Olá, ${str(data.firstName)}.` : 'Olá.';
  switch (template as TemplateName) {
    case 'email_verification':
      return layout(
        'Confirme seu e-mail',
        [
          hello,
          'Confirme seu e-mail para ativar sua conta. O link vale por 24 horas.',
          'Se não foi você, ignore esta mensagem.',
        ],
        { label: 'Confirmar e-mail', url: link(webBaseUrl, '/verificar-email', secrets.token) },
      );
    case 'password_reset':
      return layout(
        'Redefinição de senha',
        [
          hello,
          'Recebemos um pedido para redefinir sua senha. O link vale por 1 hora e só pode ser usado uma vez.',
          'Se não foi você, ignore esta mensagem: sua senha continua a mesma.',
        ],
        { label: 'Criar nova senha', url: link(webBaseUrl, '/redefinir-senha', secrets.token) },
      );
    case 'account_exists':
      return layout(
        'Você já tem uma conta',
        [
          hello,
          'Alguém tentou criar uma conta com este e-mail, mas você já tem uma.',
          'Se esqueceu a senha, use a opção "Esqueci minha senha" na tela de entrada. Se não foi você, ignore esta mensagem.',
        ],
        { label: 'Ir para a entrada', url: `${webBaseUrl}/entrar` },
      );
    case 'password_changed':
      return layout('Sua senha foi alterada', [
        hello,
        'A senha da sua conta foi alterada e todas as sessões abertas foram encerradas.',
        'Se não foi você, redefina a senha agora e fale com o suporte.',
      ]);
    case 'organization_invitation': {
      const org = str(data.organizationName) || 'uma organização';
      const inviter = str(data.inviterName);
      const role = str(data.roleName);
      const expires = str(data.expiresAt) ? new Date(str(data.expiresAt)) : null;
      return layout(
        `Convite para a equipe de ${org}`,
        [
          'Olá.',
          `${inviter ? `${inviter} convidou você` : 'Você foi convidado(a)'} para a equipe de ${org} no Sports Event CRM${role ? `, com o papel ${role}` : ''}.`,
          `Para aceitar, entre (ou crie sua conta) com este mesmo e-mail.${expires && !Number.isNaN(expires.getTime()) ? ` O convite vale até ${dateFmt.format(expires)}.` : ''}`,
          'Se você não esperava este convite, ignore esta mensagem.',
        ],
        { label: 'Aceitar convite', url: link(webBaseUrl, '/convite', secrets.token) },
      );
    }
    default:
      throw new UnknownTemplateError(`modelo desconhecido: ${template}`);
  }
}
