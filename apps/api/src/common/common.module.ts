import { Global, Module } from '@nestjs/common';
import { AuthzDeniedRecorder } from './access/authz-denied';
import { MembershipResolver } from './access/membership-resolver';
import { AuditService } from './audit/audit.service';
import { IdempotencyService } from './http/idempotency';
import { OutboxService } from './notifications/outbox.service';

@Global()
@Module({
  providers: [AuditService, OutboxService, MembershipResolver, AuthzDeniedRecorder, IdempotencyService],
  exports: [AuditService, OutboxService, MembershipResolver, AuthzDeniedRecorder, IdempotencyService],
})
export class CommonModule {}
