import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  batchListResponseSchema,
  batchResponseSchema,
  couponListResponseSchema,
  couponResponseSchema,
  createBatchRequestSchema,
  createCouponRequestSchema,
  createDocumentRequestSchema,
  createDocumentVersionRequestSchema,
  documentListResponseSchema,
  documentResponseSchema,
  envelopeSchema,
  eventResponseSchema,
  publicationCheckResponseSchema,
  updateBatchRequestSchema,
  updateCouponRequestSchema,
} from '@crm/validation';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { ApiOrgSlug, CurrentActor, RequirePermission } from '../../common/access/access.decorators';
import type { ActorContext } from '../../common/access/actor';
import { ifMatchVersion, setEtag } from '../../common/http/etag';
import { requestMeta, type RequestWithAuth } from '../identity/request-context';
import { PublicationService } from '../events/publication.service';
import { DocumentsService } from './documents.service';
import { PricingService } from './pricing.service';

class CreateBatchDto extends createZodDto(createBatchRequestSchema) {}
class UpdateBatchDto extends createZodDto(updateBatchRequestSchema) {}
class CreateCouponDto extends createZodDto(createCouponRequestSchema) {}
class UpdateCouponDto extends createZodDto(updateCouponRequestSchema) {}
class CreateDocumentDto extends createZodDto(createDocumentRequestSchema) {}
class CreateDocumentVersionDto extends createZodDto(createDocumentVersionRequestSchema) {}

class BatchEnvelope extends createZodDto(envelopeSchema(batchResponseSchema)) {}
class BatchListEnvelope extends createZodDto(envelopeSchema(batchListResponseSchema)) {}
class CouponEnvelope extends createZodDto(envelopeSchema(couponResponseSchema)) {}
class CouponListEnvelope extends createZodDto(envelopeSchema(couponListResponseSchema)) {}
class DocumentEnvelope extends createZodDto(envelopeSchema(documentResponseSchema)) {}
class DocumentListEnvelope extends createZodDto(envelopeSchema(documentListResponseSchema)) {}
class PublicationCheckEnvelope extends createZodDto(envelopeSchema(publicationCheckResponseSchema)) {}
class EventStateEnvelope extends createZodDto(envelopeSchema(eventResponseSchema)) {}

const uuid = new ParseUUIDPipe({ version: '7' });

/** Lotes da divisão (API §5.3; PRD §7.3). Edição exige `If-Match`. */
@ApiTags('Preços')
@ApiOrgSlug()
@Controller('orgs/:orgSlug/events/:eventId/divisions/:divisionId/batches')
export class BatchesController {
  constructor(private readonly pricing: PricingService) {}

  @RequirePermission('events.read', { event: 'fromParam' })
  @Get()
  @ApiOkResponse({ type: BatchListEnvelope })
  list(@Param('eventId', uuid) eventId: string, @Param('divisionId', uuid) divisionId: string) {
    return this.pricing.listBatches(eventId, divisionId);
  }

  @RequirePermission('pricing.manage', { event: 'fromParam' })
  @Post()
  @ApiCreatedResponse({ type: BatchEnvelope })
  async create(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Param('divisionId', uuid) divisionId: string,
    @Body() body: CreateBatchDto,
  ) {
    const batch = await this.pricing.createBatch(actor, eventId, divisionId, body, requestMeta(req));
    setEtag(res, batch.version);
    return batch;
  }

  @RequirePermission('pricing.manage', { event: 'fromParam' })
  @Patch(':batchId')
  @ApiOkResponse({ type: BatchEnvelope })
  async update(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Param('divisionId', uuid) divisionId: string,
    @Param('batchId', uuid) batchId: string,
    @Body() body: UpdateBatchDto,
  ) {
    const batch = await this.pricing.updateBatch(
      actor,
      eventId,
      divisionId,
      batchId,
      body,
      ifMatchVersion(req),
      requestMeta(req),
    );
    setEtag(res, batch.version);
    return batch;
  }

  @RequirePermission('pricing.manage', { event: 'fromParam' })
  @Delete(':batchId')
  @HttpCode(204)
  @ApiNoContentResponse()
  async remove(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('eventId', uuid) eventId: string,
    @Param('divisionId', uuid) divisionId: string,
    @Param('batchId', uuid) batchId: string,
  ): Promise<void> {
    await this.pricing.deleteBatch(
      actor,
      eventId,
      divisionId,
      batchId,
      ifMatchVersion(req),
      requestMeta(req),
    );
  }
}

/** Cupons do evento (API §5.3; PRD RF11). Cupom não é excluído, só desativado. */
@ApiTags('Preços')
@ApiOrgSlug()
@Controller('orgs/:orgSlug/events/:eventId/coupons')
export class CouponsController {
  constructor(private readonly pricing: PricingService) {}

  @RequirePermission('events.read', { event: 'fromParam' })
  @Get()
  @ApiOkResponse({ type: CouponListEnvelope })
  list(@Param('eventId', uuid) eventId: string) {
    return this.pricing.listCoupons(eventId);
  }

  @RequirePermission('coupons.manage', { event: 'fromParam' })
  @Post()
  @ApiCreatedResponse({ type: CouponEnvelope })
  async create(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Body() body: CreateCouponDto,
  ) {
    const coupon = await this.pricing.createCoupon(actor, eventId, body, requestMeta(req));
    setEtag(res, coupon.version);
    return coupon;
  }

  @RequirePermission('coupons.manage', { event: 'fromParam' })
  @Patch(':couponId')
  @ApiOkResponse({ type: CouponEnvelope })
  async update(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Param('couponId', uuid) couponId: string,
    @Body() body: UpdateCouponDto,
  ) {
    const coupon = await this.pricing.updateCoupon(
      actor,
      eventId,
      couponId,
      body,
      ifMatchVersion(req),
      requestMeta(req),
    );
    setEtag(res, coupon.version);
    return coupon;
  }
}

/** Documentos do evento com versões imutáveis (PRD RF67). Uma versão publicada não muda nem some. */
@ApiTags('Documentos')
@ApiOrgSlug()
@Controller('orgs/:orgSlug/events/:eventId/documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @RequirePermission('events.read', { event: 'fromParam' })
  @Get()
  @ApiOkResponse({ type: DocumentListEnvelope })
  list(@Param('eventId', uuid) eventId: string) {
    return this.documents.list(eventId);
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Post()
  @ApiCreatedResponse({ type: DocumentEnvelope })
  create(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('eventId', uuid) eventId: string,
    @Body() body: CreateDocumentDto,
  ) {
    return this.documents.create(actor, eventId, body, requestMeta(req));
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Post(':documentId/versions')
  @ApiCreatedResponse({ type: DocumentEnvelope })
  addVersion(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('eventId', uuid) eventId: string,
    @Param('documentId', uuid) documentId: string,
    @Body() body: CreateDocumentVersionDto,
  ) {
    return this.documents.addVersion(actor, eventId, documentId, body, requestMeta(req));
  }
}

/** Publicação, pausa e retomada (PRD RF14, §5.2.1). Todas exigem `If-Match` com a versão do evento. */
@ApiTags('Eventos')
@ApiOrgSlug()
@Controller('orgs/:orgSlug/events/:eventId')
export class PublicationController {
  constructor(private readonly publication: PublicationService) {}

  @RequirePermission('events.read', { event: 'fromParam' })
  @Get('publication-check')
  @ApiOkResponse({ type: PublicationCheckEnvelope })
  check(@Param('eventId', uuid) eventId: string) {
    return this.publication.check(eventId);
  }

  @RequirePermission('events.publish', { event: 'fromParam' })
  @Post('publish')
  @HttpCode(200)
  @ApiOkResponse({ type: EventStateEnvelope })
  async publish(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
  ) {
    const event = await this.publication.publish(actor, eventId, ifMatchVersion(req), requestMeta(req));
    setEtag(res, event.version);
    return event;
  }

  @RequirePermission('events.publish', { event: 'fromParam' })
  @Post('pause')
  @HttpCode(200)
  @ApiOkResponse({ type: EventStateEnvelope })
  async pause(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
  ) {
    const event = await this.publication.setPaused(
      actor,
      eventId,
      true,
      ifMatchVersion(req),
      requestMeta(req),
    );
    setEtag(res, event.version);
    return event;
  }

  @RequirePermission('events.publish', { event: 'fromParam' })
  @Post('resume')
  @HttpCode(200)
  @ApiOkResponse({ type: EventStateEnvelope })
  async resume(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
  ) {
    const event = await this.publication.setPaused(
      actor,
      eventId,
      false,
      ifMatchVersion(req),
      requestMeta(req),
    );
    setEtag(res, event.version);
    return event;
  }
}
