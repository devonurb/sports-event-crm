import { Body, Controller, Get, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  createOrganizationRequestSchema,
  envelopeSchema,
  organizationMeResponseSchema,
  organizationResponseSchema,
  updateOrganizationRequestSchema,
} from '@crm/validation';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import {
  ApiOrgSlug,
  Authenticated,
  CurrentActor,
  OrgMember,
  RequirePermission,
} from '../../common/access/access.decorators';
import type { ActorContext } from '../../common/access/actor';
import { ifMatchVersion, setEtag } from '../../common/http/etag';
import { requestMeta, type RequestWithAuth } from '../identity/request-context';
import { OrganizationsService } from './organizations.service';

class CreateOrganizationDto extends createZodDto(createOrganizationRequestSchema) {}
class UpdateOrganizationDto extends createZodDto(updateOrganizationRequestSchema) {}
class OrganizationEnvelope extends createZodDto(envelopeSchema(organizationResponseSchema)) {}
class OrganizationMeEnvelope extends createZodDto(envelopeSchema(organizationMeResponseSchema)) {}

@ApiTags('Organização')
@Controller('orgs')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  /** Cadastro de organização com aceite do DPA; quem cria vira Proprietário (PRD RF01; SECURITY-LGPD §2). */
  @Authenticated()
  @Post()
  @ApiCreatedResponse({ type: OrganizationEnvelope })
  async create(
    @Req() req: RequestWithAuth,
    @Body() body: CreateOrganizationDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const org = await this.organizations.create(req.auth!.userId, body, requestMeta(req));
    setEtag(res, org.version);
    return org;
  }

  /** Papel, permissões efetivas, escopo de eventos e MFA (RBAC §9.4). */
  @OrgMember()
  @ApiOrgSlug()
  @Get(':orgSlug/me')
  @ApiOkResponse({ type: OrganizationMeEnvelope })
  me(@CurrentActor() actor: ActorContext) {
    return this.organizations.me(actor);
  }

  @RequirePermission('organization.read')
  @ApiOrgSlug()
  @Get(':orgSlug')
  @ApiOkResponse({ type: OrganizationEnvelope })
  async get(@CurrentActor() actor: ActorContext, @Res({ passthrough: true }) res: Response) {
    const org = await this.organizations.get(actor);
    setEtag(res, org.version);
    return org;
  }

  @RequirePermission('organization.update')
  @ApiOrgSlug()
  @Patch(':orgSlug')
  @ApiOkResponse({ type: OrganizationEnvelope })
  async update(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Body() body: UpdateOrganizationDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const org = await this.organizations.update(actor, body, ifMatchVersion(req), requestMeta(req));
    setEtag(res, org.version);
    return org;
  }
}
