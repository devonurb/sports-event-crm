import nodemailer, { type Transporter } from 'nodemailer';
import QRCode from 'qrcode';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import type { Mailer } from '../outbox/dispatcher.js';
import type { RenderedEmail } from './templates.js';

/** Envio por SMTP (Mailpit em desenvolvimento; provedor transacional em produção). */
export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;

  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    const options: SMTPTransport.Options = {
      url: smtpUrl,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    };
    this.transport = nodemailer.createTransport(options);
  }

  async send(message: RenderedEmail & { to: string }): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      attachments: await Promise.all(
        (message.qrCodes ?? []).map(async (q) => ({
          filename: `${q.label.replace(/[^A-Za-z0-9-]+/g, '_').slice(0, 40) || 'inscricao'}.png`,
          cid: q.cid,
          contentType: 'image/png',
          content: await QRCode.toBuffer(q.content, { errorCorrectionLevel: 'M', margin: 2, width: 400 }),
        })),
      ),
    });
  }

  close(): void {
    this.transport.close();
  }
}
