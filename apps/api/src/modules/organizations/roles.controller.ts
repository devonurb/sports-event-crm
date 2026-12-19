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
  Query,
  Req,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@crm/shared-types';
import {
  auditLogListResponseSchema,
  auditLogQuerySchema,
  createRoleRequestSchema,
  envelopeSchema,
  permissionCatalogResponseSchema,
  roleListResponseSchema,
  roleResponseSchema,
  updateRoleRequestSchema,
} from '@crm/validation';
import { createZodDto } from 'nestjs-zod';
import { ApiOrgSlug, CurrentActor, RequirePermission } from '../../common/access/access.decorators';
import type { ActorContext } from '../../common/access/actor';
import { ifMatchVersion } from '../../common/http/etag';
import { requestMeta, type RequestWithAuth } from '../identity/request-context';
import { AuditLogsService } from './audit-logs.service';
import { RolesService } from './roles.service';

class CreateRoleDto extends createZodDto(createRoleRequestSchema) {}
class UpdateRoleDto extends createZodDto(updateRoleRequestSchema) {}
class AuditLogQueryDto extends createZodDto(auditLogQuerySchema) {}
class RoleEnvelope extends createZodDto(envelopeSchema(roleResponseSchema)) {}
class RoleListEnvelope extends createZodDto(envelopeSchema(roleListResponseSchema)) {}
class PermissionCatalogEnvelope extends createZodDto(envelopeSchema(permissionCatalogResponseSchema)) {}
class AuditLogListEnvelope extends createZodDto(envelopeSchema(auditLogListResponseSchema)) {}

const uuid = new ParseUUIDPipe({ version: '7' });

/** Papéis e catálogo de permissões (API §5.1). Edição exige `If-Match` com a `version` do papel. */
@ApiTags('Papéis')
@ApiOrgSlug()
@Controller('orgs/:orgSlug')
export class RolesController {
  constructor(
    private readonly roles: RolesService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  @RequirePermission('members.read')
  @Get('permissions')
  @ApiOkResponse({ type: PermissionCatalogEnvelope })
  catalog() {
    return PERMISSIONS.map(({ key, group, scope, sensitivity, requiresMfa, description }) => ({
      key,
      group,
      scope,
      sensitivity,
      requiresMfa,
      description,
    }));
  }

  @RequirePermission('members.read')
  @Get('roles')
  @ApiOkResponse({ type: RoleListEnvelope })
  list() {
    return this.roles.list();
  }

  @RequirePermission('roles.manage')
  @Post('roles')
  @ApiCreatedResponse({ type: RoleEnvelope })
  create(@CurrentActor() actor: ActorContext, @Req() req: RequestWithAuth, @Body() body: CreateRoleDto) {
    return this.roles.create(actor, body, requestMeta(req));
  }

  @RequirePermission('roles.manage')
  @Patch('roles/:roleId')
  @ApiOkResponse({ type: RoleEnvelope })
  update(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('roleId', uuid) roleId: string,
    @Body() body: UpdateRoleDto,
  ) {
    return this.roles.update(actor, roleId, body, ifMatchVersion(req), requestMeta(req));
  }

  @RequirePermission('roles.manage')
  @Post('roles/:roleId/reset')
  @HttpCode(200)
  @ApiOkResponse({ type: RoleEnvelope })
  reset(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('roleId', uuid) roleId: string,
  ) {
    return this.roles.reset(actor, roleId, ifMatchVersion(req), requestMeta(req));
  }

  @RequirePermission('roles.manage')
  @Delete('roles/:roleId')
  @HttpCode(204)
  @ApiNoContentResponse()
  async remove(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('roleId', uuid) roleId: string,
  ): Promise<void> {
    await this.roles.remove(actor, roleId, ifMatchVersion(req), requestMeta(req));
  }

  @RequirePermission('audit.read')
  @Get('audit-logs')
  @ApiOkResponse({ type: AuditLogListEnvelope })
  auditLog(@Query() query: AuditLogQueryDto) {
    return this.auditLogs.list(query);
  }
}
