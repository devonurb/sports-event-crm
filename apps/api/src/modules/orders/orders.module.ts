import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { RegistrationsController } from './registrations.controller';
import { RegistrationsService } from './registrations.service';

/** Pedido público, inscrições e reservas (S5). */
@Module({
  imports: [OrganizationsModule],
  controllers: [OrdersController, RegistrationsController],
  providers: [OrdersService, RegistrationsService],
  exports: [OrdersService],
})
export class OrdersModule {}
