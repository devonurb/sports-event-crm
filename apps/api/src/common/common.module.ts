import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit/audit.service';
import { OutboxService } from './notifications/outbox.service';

@Global()
@Module({ providers: [AuditService, OutboxService], exports: [AuditService, OutboxService] })
export class CommonModule {}
