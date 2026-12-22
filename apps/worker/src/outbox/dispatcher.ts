import { open, type Keyring } from '@crm/crypto';
import type { Pool, PoolClient } from 'pg';
import { renderEmail, UnknownTemplateError, type RenderedEmail } from '../email/templates.js';

export interface Mailer {
  send(message: RenderedEmail & { to: string }): Promise<void>;
}

export interface DispatcherLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface DispatcherOptions {
  keyring: Keyring;
  webBaseUrl: string;
  maxAttempts: number;
  /** Relógio para testes. Sem ele, vale o relógio do banco (`now()`), o mesmo dos valores padrão das colunas. */
  now?: () => Date;
}

interface NotificationRow {
  id: string;
  template: string;
  recipient: string;
  payload: { data?: Record<string, unknown>; sealed?: string | null };
  attempts: number;
}

/** Mesma AAD usada pela API ao selar (apps/api/src/common/notifications/outbox.service.ts). */
const outboxAad = (id: string) => `notifications.payload:${id}`;

/** Recuo exponencial: 30 s, 1 min, 2 min... até 1 h. */
export function backoffMs(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(attempts - 1, 0), 60 * 60 * 1000);
}

/**
 * Despachante da outbox de e-mails (DATABASE §6.1). Uma transação por notificação:
 *   SELECT ... FOR UPDATE SKIP LOCKED  → vários workers não pegam a mesma linha;
 *   envia; marca SENT (e apaga o segredo selado) ou agenda nova tentativa.
 * Entrega "pelo menos uma vez": se o processo cair entre o envio e o COMMIT, o e-mail sai de novo.
 * Os logs trazem só id, modelo e resultado: nunca destinatário nem conteúdo.
 */
/**
 * Motivo da falha seguro para banco e log: a classe do erro e, de erros do nodemailer, o código (EAUTH, EENVELOPE,
 * ECONNECTION...) e o código de resposta SMTP. Nunca a mensagem, que pode ecoar o destinatário.
 */
export function failureReason(err: unknown): string {
  if (!(err instanceof Error)) return 'Error';
  const { code, responseCode } = err as { code?: unknown; responseCode?: unknown };
  const parts = [err.name];
  if (typeof code === 'string' && /^[A-Z_]{2,32}$/.test(code)) parts.push(code);
  if (typeof responseCode === 'number' && Number.isInteger(responseCode)) parts.push(String(responseCode));
  return parts.join(' ');
}

export class OutboxDispatcher {
  private readonly clock: (() => Date) | undefined;

  constructor(
    private readonly pool: Pool,
    private readonly mailer: Mailer,
    private readonly logger: DispatcherLogger,
    private readonly options: DispatcherOptions,
  ) {
    this.clock = options.now;
  }

  /** Instante a usar nas consultas: o do teste, ou NULL para o SQL usar now() do banco. */
  private nowParam(): Date | null {
    return this.clock ? this.clock() : null;
  }

  /** Processa até `limit` notificações; devolve quantas tratou (para decidir se continua sem esperar). */
  async runOnce(limit = 20): Promise<number> {
    let handled = 0;
    while (handled < limit && (await this.processNext())) handled++;
    return handled;
  }

  private async processNext(): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<NotificationRow>(
        `SELECT id, template, recipient, payload, attempts
           FROM notifications
          WHERE status = 'QUEUED' AND channel = 'EMAIL'
            -- +1 ms: a coluna é timestamp(3) e arredonda o instante gravado; sem a folga, uma linha gravada no
            -- mesmo milissegundo ainda não estaria "vencida".
            AND next_attempt_at <= COALESCE($1::timestamptz, now())::timestamp + interval '1 millisecond'
          ORDER BY next_attempt_at
          LIMIT 1
          FOR UPDATE SKIP LOCKED`,
        [this.nowParam()],
      );
      const row = rows[0];
      if (!row) {
        await client.query('COMMIT');
        return false;
      }
      await this.deliver(client, row);
      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  private async deliver(client: PoolClient, row: NotificationRow): Promise<void> {
    const attempts = row.attempts + 1;
    try {
      const secrets = row.payload.sealed
        ? (JSON.parse(
            open(this.options.keyring, Buffer.from(row.payload.sealed, 'base64'), outboxAad(row.id)).toString(
              'utf8',
            ),
          ) as Record<string, string>)
        : {};
      const email = renderEmail({
        template: row.template,
        data: row.payload.data ?? {},
        secrets,
        webBaseUrl: this.options.webBaseUrl,
      });
      await this.mailer.send({ ...email, to: row.recipient });
      await client.query(
        `UPDATE notifications
            SET status = 'SENT', sent_at = COALESCE($2::timestamptz, now())::timestamp, attempts = $3,
                last_error = NULL, payload = payload - 'sealed'
          WHERE id = $1`,
        [row.id, this.nowParam(), attempts],
      );
      this.logger.info({ notificationId: row.id, template: row.template, attempts }, 'e-mail enviado');
    } catch (err) {
      // Modelo desconhecido ou selo ilegível não melhoram com nova tentativa.
      const permanent =
        err instanceof UnknownTemplateError || /Texto cifrado|token ausente/.test(String(err));
      const giveUp = permanent || attempts >= this.options.maxAttempts;
      const reason = failureReason(err);
      await client.query(
        `UPDATE notifications
            SET attempts = $2, last_error = $3,
                next_attempt_at = COALESCE($4::timestamptz, now())::timestamp + make_interval(secs => $6::double precision / 1000),
                status = CASE WHEN $5 THEN 'FAILED'::"NotificationStatus" ELSE status END,
                payload = CASE WHEN $5 THEN payload - 'sealed' ELSE payload END
          WHERE id = $1`,
        [row.id, attempts, reason, this.nowParam(), giveUp, backoffMs(attempts)],
      );
      const log = giveUp ? this.logger.error.bind(this.logger) : this.logger.warn.bind(this.logger);
      log(
        { notificationId: row.id, template: row.template, attempts, reason, permanent },
        'falha ao enviar e-mail',
      );
    }
  }
}
