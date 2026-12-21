import { Module } from '@nestjs/common';
import {
  BatchesController,
  CouponsController,
  DocumentsController,
  PublicationController,
} from '../pricing/pricing.controller';
import { DocumentsService } from '../pricing/documents.service';
import { PricingService } from '../pricing/pricing.service';
import { PublicController } from '../public/public.controller';
import { PublicService } from '../public/public.service';
import {
  CatalogController,
  EventsController,
  FormFieldsController,
  StructureController,
} from './events.controller';
import { EventsService } from './events.service';
import { FormFieldsService } from './form-fields.service';
import { PublicationService } from './publication.service';
import { StructureService } from './structure.service';

/**
 * Eventos, estrutura esportiva e campos do formulário (S3); lotes, cupons, documentos, publicação e
 * superfície pública (S4). Um só módulo porque tudo gira em torno do evento e compartilha o `structure-store`.
 */
@Module({
  controllers: [
    CatalogController,
    EventsController,
    StructureController,
    FormFieldsController,
    BatchesController,
    CouponsController,
    DocumentsController,
    PublicationController,
    PublicController,
  ],
  providers: [
    EventsService,
    StructureService,
    FormFieldsService,
    PricingService,
    DocumentsService,
    PublicationService,
    PublicService,
  ],
})
export class EventsModule {}
