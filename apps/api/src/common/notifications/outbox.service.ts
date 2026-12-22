import { Inject, Injectable } from '@nestjs/common';
import { seal, type Keyring } from '@crm/crypto';
import { uuidv7 } from '@crm/shared-types';
import type { Prisma } from '@prisma/client';
import { KEYRING } from '../security/security.module';

/** Modelos de e-mail conhecidos pelo worker (apps/worker/src/email/templates.ts). */
export type PlatformEmailTemplate =
  'email_verification' | 'password_reset' | 'account_exists' | 'password_changed';

/** Modelos de e-mail de uma organização (gravados com o contexto dela). */
export type OrganizationEmailTemplate =
  'organization_invitation' | 'order_created' | 'registration_confirmed';

export interface PlatformEmail {
  template: PlatformEmailTemplate;
  recipient: string;
  /** Dados do texto do e-mail (ex.: primeiro nome). */
  data?: Record<string, string>;
  /** Segredos (ex.: token do link). Vão cifrados com o chaveiro e o worker apaga depois do envio. */
  secrets?: Record<string, string>;
}

/** AAD do selo: amarra o conteúdo cifrado à notificação (o worker usa a mesma). */
export const outboxAad = (notificationId: string) => `notifications.payload:${notificationId}`;

/**
 * Outbox de e-mails (DATABASE §6.1): a notificação é gravada na mesma transação do fato e o worker envia.
 * Se a transação fizer rollback, nenhum e-mail sai.
 */
@Injectable()
export class OutboxService {
  constructor(@Inject(KEYRING) private readonly keyring: Keyring) {}

  async enqueuePlatformEmail(tx: Prisma.TransactionClient, email: PlatformEmail): Promise<void> {
    await this.enqueue(tx, null, email);
  }

  /** E-mail de uma organização: exige a transação com o contexto dela (política tenant_isolation). */
  async enqueueOrganizationEmail(
    tx: Prisma.TransactionClient,
    organizationId: string,
    email: Omit<PlatformEmail, 'template'> & { template: OrganizationEmailTemplate },
  ): Promise<void> {
    await this.enqueue(tx, organizationId, email);
  }

  private async enqueue(
    tx: Prisma.TransactionClient,
    organizationId: string | null,
    email: Omit<PlatformEmail, 'template'> & { template: PlatformEmailTemplate | OrganizationEmailTemplate },
  ): Promise<void> {
    const id = uuidv7();
    const payload: Record<string, unknown> = { data: email.data ?? {} };
    if (email.secrets) {
      payload.sealed = seal(this.keyring, JSON.stringify(email.secrets), outboxAad(id)).toString('base64');
    }
    // createMany = INSERT sem RETURNING: a API não lê e-mails da plataforma (migração identity).
    await tx.notification.createMany({
      data: [
        {
          id,
          organizationId,
          channel: 'EMAIL',
          template: email.template,
          recipient: email.recipient,
          payload: payload as Prisma.InputJsonValue,
        },
      ],
    });
  }
}
