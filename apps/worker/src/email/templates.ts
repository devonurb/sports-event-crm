/**
 * Modelos dos e-mails da plataforma. Texto e HTML gerados aqui; todo valor dinâmico passa por `escapeHtml`.
 * Tokens vão no fragmento (`#token=`): o fragmento não é enviado ao servidor, então não aparece em log de
 * acesso nem em cabeçalho Referer.
 */
export type TemplateName =
  | 'email_verification'
  | 'password_reset'
  | 'account_exists'
  | 'password_changed'
  | 'organization_invitation'
  | 'order_created'
  | 'registration_confirmed';

/** QR Code a anexar como imagem embutida (`cid:`); o dispatcher gera o PNG. */
export interface InlineQr {
  cid: string;
  content: string;
  label: string;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
  qrCodes?: InlineQr[];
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

function layout(
  subject: string,
  paragraphs: string[],
  action?: { label: string; url: string },
  qrCodes: InlineQr[] = [],
) {
  const text = [
    ...paragraphs,
    ...(action ? [`${action.label}: ${action.url}`] : []),
    '',
    '— Sports Event CRM',
  ].join('\n\n');
  const html = `<!doctype html><html lang="pt-BR"><body style="font-family:Arial,sans-serif;line-height:1.5;color:#1a1a1a">
${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n')}
${qrCodes
  .map(
    (q) =>
      `<p style="margin:16px 0 4px"><strong>${escapeHtml(q.label)}</strong></p><p><img src="cid:${escapeHtml(q.cid)}" alt="QR Code da inscrição ${escapeHtml(q.label)}" width="200" height="200"></p>`,
  )
  .join('\n')}
${action ? `<p><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#fff;text-decoration:none;border-radius:6px">${escapeHtml(action.label)}</a></p><p style="font-size:12px;color:#555">Se o botão não funcionar, copie e cole no navegador: ${escapeHtml(action.url)}</p>` : ''}
<p style="font-size:12px;color:#555">— Sports Event CRM</p>
</body></html>`;
  return { subject, text, html, ...(qrCodes.length > 0 && { qrCodes }) };
}

interface ItemLine {
  code: string;
  division: string;
  participant: string;
  team: string | null;
}

/** Itens do pedido (JSON gravado pela API); entradas malformadas são descartadas. */
function items(value: unknown): ItemLine[] {
  try {
    const parsed: unknown = JSON.parse(str(value) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((i: Record<string, unknown>) =>
      typeof i?.code === 'string' && typeof i.division === 'string'
        ? [{ code: i.code, division: i.division, participant: str(i.participant), team: str(i.team) || null }]
        : [],
    );
  } catch {
    return [];
  }
}

const itemLine = (i: ItemLine) =>
  `${i.code} · ${i.division} · ${i.team ? `Equipe ${i.team}` : i.participant}`;

function brl(cents: unknown): string {
  const n = Number(str(cents));
  return Number.isFinite(n)
    ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n / 100)
    : '';
}

function when(iso: unknown, timeZone: unknown): string {
  const d = new Date(str(iso));
  if (Number.isNaN(d.getTime())) return '';
  const zone = str(timeZone) || 'America/Sao_Paulo';
  try {
    return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeStyle: 'short', timeZone: zone }).format(
      d,
    );
  } catch {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: 'America/Sao_Paulo',
    }).format(d);
  }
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
    case 'order_created': {
      const event = str(data.eventName) || 'o evento';
      const lines = items(data.items);
      return layout(
        `Pedido recebido: ${event}`,
        [
          hello,
          `Recebemos seu pedido para ${event}${brl(data.total) ? `, no valor de ${brl(data.total)}` : ''}.`,
          ...lines.map(itemLine),
          `As vagas ficam reservadas até ${when(data.expiresAt, data.eventTimezone)} (horário do evento). Depois disso, sem pagamento, a reserva é liberada.`,
          'A inscrição só é confirmada quando o pagamento for aprovado. Guarde este e-mail: o link abaixo é a chave do seu pedido.',
        ],
        { label: 'Acompanhar pedido', url: link(webBaseUrl, '/pedido', secrets.orderToken) },
      );
    }
    case 'registration_confirmed': {
      const event = str(data.eventName) || 'o evento';
      const lines = items(data.items);
      let checkins: { code: string; token: string }[] = [];
      try {
        const parsed: unknown = JSON.parse(secrets.checkins ?? '[]');
        if (Array.isArray(parsed)) {
          checkins = parsed.filter(
            (c: Record<string, unknown>) =>
              typeof c?.code === 'string' && typeof c.token === 'string' && TOKEN_FORMAT.test(c.token),
          ) as { code: string; token: string }[];
        }
      } catch {
        checkins = [];
      }
      const qrCodes = checkins.map((c, i) => {
        const line = lines.find((l) => l.code === c.code);
        return { cid: `qr-${i}@crm`, content: c.token, label: line ? itemLine(line) : c.code };
      });
      return layout(
        `Inscrição confirmada: ${event}`,
        [
          hello,
          `Sua inscrição em ${event} está confirmada. O evento começa em ${when(data.eventStartsAt, data.eventTimezone)}.`,
          ...lines.map(itemLine),
          'Apresente o QR Code de cada inscrição no credenciamento. Ele é pessoal: não publique em redes sociais.',
        ],
        { label: 'Ver pedido', url: link(webBaseUrl, '/pedido', secrets.orderToken) },
        qrCodes,
      );
    }
    default:
      throw new UnknownTemplateError(`modelo desconhecido: ${template}`);
  }
}
