import { Module } from '@nestjs/common';
import {
  CatalogController,
  EventsController,
  FormFieldsController,
  StructureController,
} from './events.controller';
import { EventsService } from './events.service';
import { FormFieldsService } from './form-fields.service';
import { StructureService } from './structure.service';

/** Eventos, estrutura esportiva e campos do formulário (S3). */
@Module({
  controllers: [CatalogController, EventsController, StructureController, FormFieldsController],
  providers: [EventsService, StructureService, FormFieldsService],
})
export class EventsModule {}
