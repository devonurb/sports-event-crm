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
} from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  acceptInvitationRequestSchema,
  acceptInvitationResponseSchema,
  envelopeSchema,
  inviteMemberRequestSchema,
  memberListResponseSchema,
  memberResponseSchema,
  updateMemberRequestSchema,
} from '@crm/validation';
import { createZodDto } from 'nestjs-zod';
import {
  ApiOrgSlug,
  Authenticated,
  CurrentActor,
  RequirePermission,
} from '../../common/access/access.decorators';
import type { ActorContext } from '../../common/access/actor';
import { requestMeta, type RequestWithAuth } from '../identity/request-context';
import { InvitationsService, MembersService } from './members.service';

class InviteMemberDto extends createZodDto(inviteMemberRequestSchema) {}
class UpdateMemberDto extends createZodDto(updateMemberRequestSchema) {}
class AcceptInvitationDto extends createZodDto(acceptInvitationRequestSchema) {}
class MemberEnvelope extends createZodDto(envelopeSchema(memberResponseSchema)) {}
class MemberListEnvelope extends createZodDto(envelopeSchema(memberListResponseSchema)) {}
class AcceptInvitationEnvelope extends createZodDto(envelopeSchema(acceptInvitationResponseSchema)) {}

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('Equipe')
@ApiOrgSlug()
@Controller('orgs/:orgSlug/members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @RequirePermission('members.read')
  @Get()
  @ApiOkResponse({ type: MemberListEnvelope })
  list(@CurrentActor() actor: ActorContext) {
    return this.members.list(actor);
  }

  /** Convida por e-mail; convite pendente para o mesmo e-mail é reenviado (RF03; R2, R3, R8). */
  @RequirePermission('members.invite')
  @Post('invitations')
  @ApiCreatedResponse({ type: MemberEnvelope })
  invite(@CurrentActor() actor: ActorContext, @Req() req: RequestWithAuth, @Body() body: InviteMemberDto) {
    return this.members.invite(actor, body, requestMeta(req));
  }

  @RequirePermission('members.update_role')
  @Patch(':membershipId')
  @ApiOkResponse({ type: MemberEnvelope })
  update(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('membershipId', uuid) membershipId: string,
    @Body() body: UpdateMemberDto,
  ) {
    return this.members.update(actor, membershipId, body, requestMeta(req));
  }

  /** Revoga o acesso (ou cancela o convite pendente). */
  @RequirePermission('members.revoke')
  @Delete(':membershipId')
  @HttpCode(204)
  @ApiNoContentResponse()
  async revoke(
    @CurrentActor() actor: ActorContext,
    @Req() req: RequestWithAuth,
    @Param('membershipId', uuid) membershipId: string,
  ): Promise<void> {
    await this.members.revoke(actor, membershipId, requestMeta(req));
  }
}

@ApiTags('Conta')
@Controller('account/invitations')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  /** Aceite pelo e-mail convidado (R6). O token vem no corpo (o link do e-mail o leva no fragmento `#token=`). */
  @Authenticated()
  @Post('accept')
  @HttpCode(200)
  @ApiOkResponse({ type: AcceptInvitationEnvelope })
  accept(@Req() req: RequestWithAuth, @Body() body: AcceptInvitationDto) {
    return this.invitations.accept(req.auth!.userId, body.token, requestMeta(req));
  }
}
