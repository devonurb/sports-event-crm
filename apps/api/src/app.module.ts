import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ZodValidationPipe } from 'nestjs-zod';
import { AccessGuard } from './common/access/access.guard';
import { ProblemDetailsFilter } from './common/errors/problem-details.filter';
import { EnvelopeInterceptor } from './common/http/envelope.interceptor';
import { AppLoggerModule } from './common/logging/logger.module';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { TenantTransactionInterceptor } from './database/tenant-transaction.interceptor';
import { HealthModule } from './modules/health/health.module';
import { CommonModule } from './common/common.module';
import { SecurityModule } from './common/security/security.module';
import { IdentityModule } from './modules/identity/identity.module';
import { EventsModule } from './modules/events/events.module';
import { PublicCacheModule } from './modules/public/public-cache';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { OrdersModule } from './modules/orders/orders.module';

@Module({
  imports: [
    ConfigModule,
    AppLoggerModule,
    DatabaseModule,
    SecurityModule,
    PublicCacheModule,
    CommonModule,
    IdentityModule,
    OrganizationsModule,
    EventsModule,
    OrdersModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_GUARD, useClass: AccessGuard },
    // Ordem: o envelope fica por fora; a transação de tenant envolve só o handler.
    { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TenantTransactionInterceptor },
  ],
})
export class AppModule {}
