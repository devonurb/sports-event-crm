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
import { SPORTS, SPORT_TEMPLATES, expandTemplate } from '@crm/sport-configurations';
import {
  categoryResponseSchema,
  createCategoryRequestSchema,
  createDivisionRequestSchema,
  createEventRequestSchema,
  createFormFieldRequestSchema,
  divisionListResponseSchema,
  divisionResponseSchema,
  envelopeSchema,
  eventListResponseSchema,
  eventResponseSchema,
  formFieldListResponseSchema,
  formFieldResponseSchema,
  generateCategoriesRequestSchema,
  generatedCategoriesResponseSchema,
  sportCatalogResponseSchema,
  structureCheckResponseSchema,
  testProfileRequestSchema,
  testProfileResponseSchema,
  updateCategoryRequestSchema,
  updateDivisionRequestSchema,
  updateEventRequestSchema,
  updateFormFieldRequestSchema,
  type SportCatalogResponse,
} from '@crm/validation';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import {
  ApiOrgSlug,
  Authenticated,
  CurrentActor,
  RequirePermission,
} from '../../common/access/access.decorators';
import type { ActorContext } from '../../common/access/actor';
import { ifMatchVersion, setEtag } from '../../common/http/etag';
import { requestMeta, type RequestWithAuth } from '../identity/request-context';
import { EventsService } from './events.service';
import { FormFieldsService } from './form-fields.service';
import { StructureService } from './structure.service';

class CreateEventDto extends createZodDto(createEventRequestSchema) {}
class UpdateEventDto extends createZodDto(updateEventRequestSchema) {}
class CreateDivisionDto extends createZodDto(createDivisionRequestSchema) {}
class UpdateDivisionDto extends createZodDto(updateDivisionRequestSchema) {}
class CreateCategoryDto extends createZodDto(createCategoryRequestSchema) {}
class UpdateCategoryDto extends createZodDto(updateCategoryRequestSchema) {}
class GenerateCategoriesDto extends createZodDto(generateCategoriesRequestSchema) {}
class CreateFormFieldDto extends createZodDto(createFormFieldRequestSchema) {}
class UpdateFormFieldDto extends createZodDto(updateFormFieldRequestSchema) {}
class TestProfileDto extends createZodDto(testProfileRequestSchema) {}

class EventEnvelope extends createZodDto(envelopeSchema(eventResponseSchema)) {}
class EventListEnvelope extends createZodDto(envelopeSchema(eventListResponseSchema)) {}
class DivisionEnvelope extends createZodDto(envelopeSchema(divisionResponseSchema)) {}
class DivisionListEnvelope extends createZodDto(envelopeSchema(divisionListResponseSchema)) {}
class CategoryEnvelope extends createZodDto(envelopeSchema(categoryResponseSchema)) {}
class GeneratedEnvelope extends createZodDto(envelopeSchema(generatedCategoriesResponseSchema)) {}
class FormFieldEnvelope extends createZodDto(envelopeSchema(formFieldResponseSchema)) {}
class FormFieldListEnvelope extends createZodDto(envelopeSchema(formFieldListResponseSchema)) {}
class StructureCheckEnvelope extends createZodDto(envelopeSchema(structureCheckResponseSchema)) {}
class TestProfileEnvelope extends createZodDto(envelopeSchema(testProfileResponseSchema)) {}
class SportCatalogEnvelope extends createZodDto(envelopeSchema(sportCatalogResponseSchema)) {}

const uuid = new ParseUUIDPipe({ version: '7' });

/** Catálogo de modalidades e modelos (SPORTS-ENGINE §9): estático, servido do código. */
const CATALOG: SportCatalogResponse = SPORTS.map((s) => ({
  slug: s.slug,
  name: s.name,
  templates: SPORT_TEMPLATES.filter((t) => t.sport === s.slug).map((t) => ({
    key: t.key,
    version: t.version,
    name: t.name,
    description: t.description,
    divisions: expandTemplate(t).divisions.map((d) => ({ name: d.name, categories: d.categories.length })),
  })),
}));

@ApiTags('Catálogo')
@Controller('catalog')
export class CatalogController {
  @Authenticated()
  @Get('sports')
  @ApiOkResponse({ type: SportCatalogEnvelope })
  sports() {
    return CATALOG;
  }
}

/** Eventos (API §5.2). Edição exige `If-Match` com a `version` do evento. */
@ApiTags('Eventos')
@ApiOrgSlug()
@Controller('orgs/:orgSlug/events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @RequirePermission('events.read', { event: 'none' })
  @Get()
  @ApiOkResponse({ type: EventListEnvelope })
  list(@CurrentActor() actor: ActorContext) {
    return this.events.list(actor);
  }

  @RequirePermission('events.create')
  @Post()
  @ApiCreatedResponse({ type: EventEnvelope })
  async create(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Body() body: CreateEventDto,
  ) {
    const event = await this.events.create(actor, body, requestMeta(req));
    setEtag(res, event.version);
    return event;
  }

  @RequirePermission('events.read', { event: 'fromParam' })
  @Get(':eventId')
  @ApiOkResponse({ type: EventEnvelope })
  async get(@Param('eventId', uuid) eventId: string, @Res({ passthrough: true }) res: Response) {
    const event = await this.events.get(eventId);
    setEtag(res, event.version);
    return event;
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Patch(':eventId')
  @ApiOkResponse({ type: EventEnvelope })
  async update(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Body() body: UpdateEventDto,
  ) {
    const event = await this.events.update(actor, eventId, body, ifMatchVersion(req), requestMeta(req));
    setEtag(res, event.version);
    return event;
  }
}

/** Estrutura esportiva do evento (API §5.3; SPORTS-ENGINE §5–§7). */
@ApiTags('Estrutura esportiva')
@ApiOrgSlug()
@Controller('orgs/:orgSlug/events/:eventId')
export class StructureController {
  constructor(private readonly structure: StructureService) {}

  @RequirePermission('events.read', { event: 'fromParam' })
  @Get('divisions')
  @ApiOkResponse({ type: DivisionListEnvelope })
  list(@Param('eventId', uuid) eventId: string) {
    return this.structure.listDivisions(eventId);
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Post('divisions')
  @ApiCreatedResponse({ type: DivisionEnvelope })
  async createDivision(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Body() body: CreateDivisionDto,
  ) {
    const division = await this.structure.createDivision(actor, eventId, body, requestMeta(req));
    setEtag(res, division.version);
    return division;
  }

  @RequirePermission('events.read', { event: 'fromParam' })
  @Get('divisions/:divisionId')
  @ApiOkResponse({ type: DivisionEnvelope })
  async getDivision(
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Param('divisionId', uuid) divisionId: string,
  ) {
    const division = await this.structure.getDivision(eventId, divisionId);
    setEtag(res, division.version);
    return division;
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Patch('divisions/:divisionId')
  @ApiOkResponse({ type: DivisionEnvelope })
  async updateDivision(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Param('divisionId', uuid) divisionId: string,
    @Body() body: UpdateDivisionDto,
  ) {
    const division = await this.structure.updateDivision(
      actor,
      eventId,
      divisionId,
      body,
      ifMatchVersion(req),
      requestMeta(req),
    );
    setEtag(res, division.version);
    return division;
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Delete('divisions/:divisionId')
  @HttpCode(204)
  @ApiNoContentResponse()
  async archiveDivision(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('eventId', uuid) eventId: string,
    @Param('divisionId', uuid) divisionId: string,
  ): Promise<void> {
    await this.structure.archiveDivision(actor, eventId, divisionId, ifMatchVersion(req), requestMeta(req));
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Post('divisions/:divisionId/categories')
  @ApiCreatedResponse({ type: CategoryEnvelope })
  async createCategory(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Param('divisionId', uuid) divisionId: string,
    @Body() body: CreateCategoryDto,
  ) {
    const category = await this.structure.createCategory(actor, eventId, divisionId, body, requestMeta(req));
    setEtag(res, category.version);
    return category;
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Post('divisions/:divisionId/categories/generate')
  @HttpCode(200)
  @ApiOkResponse({ type: GeneratedEnvelope })
  generate(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('eventId', uuid) eventId: string,
    @Param('divisionId', uuid) divisionId: string,
    @Body() body: GenerateCategoriesDto,
  ) {
    return this.structure.generate(actor, eventId, divisionId, body, requestMeta(req));
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Patch('divisions/:divisionId/categories/:categoryId')
  @ApiOkResponse({ type: CategoryEnvelope })
  async updateCategory(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Param('divisionId', uuid) divisionId: string,
    @Param('categoryId', uuid) categoryId: string,
    @Body() body: UpdateCategoryDto,
  ) {
    const category = await this.structure.updateCategory(
      actor,
      eventId,
      divisionId,
      categoryId,
      body,
      ifMatchVersion(req),
      requestMeta(req),
    );
    setEtag(res, category.version);
    return category;
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Delete('divisions/:divisionId/categories/:categoryId')
  @HttpCode(204)
  @ApiNoContentResponse()
  async archiveCategory(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('eventId', uuid) eventId: string,
    @Param('divisionId', uuid) divisionId: string,
    @Param('categoryId', uuid) categoryId: string,
  ): Promise<void> {
    await this.structure.archiveCategory(
      actor,
      eventId,
      divisionId,
      categoryId,
      ifMatchVersion(req),
      requestMeta(req),
    );
  }

  @RequirePermission('events.read', { event: 'fromParam' })
  @Get('structure/check')
  @ApiOkResponse({ type: StructureCheckEnvelope })
  check(@Param('eventId', uuid) eventId: string) {
    return this.structure.check(eventId);
  }

  @RequirePermission('events.read', { event: 'fromParam' })
  @Post('structure/test-profile')
  @HttpCode(200)
  @ApiOkResponse({ type: TestProfileEnvelope })
  testProfile(@Param('eventId', uuid) eventId: string, @Body() body: TestProfileDto) {
    return this.structure.testProfile(eventId, body);
  }
}

/** Campos personalizados do formulário (API §5.3; PRD RF21). */
@ApiTags('Campos do formulário')
@ApiOrgSlug()
@Controller('orgs/:orgSlug/events/:eventId/form-fields')
export class FormFieldsController {
  constructor(private readonly fields: FormFieldsService) {}

  @RequirePermission('events.read', { event: 'fromParam' })
  @Get()
  @ApiOkResponse({ type: FormFieldListEnvelope })
  list(@Param('eventId', uuid) eventId: string) {
    return this.fields.list(eventId);
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Post()
  @ApiCreatedResponse({ type: FormFieldEnvelope })
  async create(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Body() body: CreateFormFieldDto,
  ) {
    const field = await this.fields.create(actor, eventId, body, requestMeta(req));
    setEtag(res, field.version);
    return field;
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Patch(':fieldId')
  @ApiOkResponse({ type: FormFieldEnvelope })
  async update(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Param('fieldId', uuid) fieldId: string,
    @Body() body: UpdateFormFieldDto,
  ) {
    const field = await this.fields.update(
      actor,
      eventId,
      fieldId,
      body,
      ifMatchVersion(req),
      requestMeta(req),
    );
    setEtag(res, field.version);
    return field;
  }

  @RequirePermission('events.update', { event: 'fromParam' })
  @Delete(':fieldId')
  @HttpCode(204)
  @ApiNoContentResponse()
  async archive(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('eventId', uuid) eventId: string,
    @Param('fieldId', uuid) fieldId: string,
  ): Promise<void> {
    await this.fields.archive(actor, eventId, fieldId, ifMatchVersion(req), requestMeta(req));
  }
}
