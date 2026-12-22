import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import {
  envelopeSchema,
  participantExportRequestSchema,
  registrationListQuerySchema,
  registrationListResponseSchema,
} from '@crm/validation';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { ApiOrgSlug, CurrentActor, RequirePermission } from '../../common/access/access.decorators';
import type { ActorContext } from '../../common/access/actor';
import { RawResponse } from '../../common/http/envelope.interceptor';
import { requestMeta, type RequestWithAuth } from '../identity/request-context';
import { RegistrationsService } from './registrations.service';

class RegistrationListQueryDto extends createZodDto(registrationListQuerySchema) {}
class ParticipantExportDto extends createZodDto(participantExportRequestSchema) {}
class RegistrationListEnvelope extends createZodDto(envelopeSchema(registrationListResponseSchema)) {}

const uuid = new ParseUUIDPipe({ version: '7' });

/** Inscrições do evento no painel (S5-08; RBAC §5). */
@ApiTags('Inscrições')
@ApiOrgSlug()
@Controller('orgs/:orgSlug/events/:eventId/registrations')
export class RegistrationsController {
  constructor(private readonly registrations: RegistrationsService) {}

  @RequirePermission('registrations.read', { event: 'fromParam' })
  @Get()
  @ApiOkResponse({ type: RegistrationListEnvelope })
  list(
    @CurrentActor() actor: ActorContext,
    @Param('eventId', uuid) eventId: string,
    @Query() query: RegistrationListQueryDto,
  ) {
    return this.registrations.list(actor, eventId, query);
  }

  /**
   * Exportação de participantes em CSV: permissão com MFA recente, colunas conforme as projeções do usuário,
   * auditada com filtros, colunas e número de linhas. O arquivo é gerado e entregue na resposta (ADR-0027).
   */
  @RequirePermission('participants.export', { event: 'fromParam' })
  @Post('export')
  @HttpCode(200)
  @RawResponse()
  @ApiProduces('text/csv')
  async export(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('eventId', uuid) eventId: string,
    @Body() body: ParticipantExportDto,
  ) {
    const file = await this.registrations.export(actor, eventId, body, requestMeta(req));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Row-Count', String(file.rowCount));
    return file.csv;
  }
}
