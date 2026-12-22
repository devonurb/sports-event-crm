import { Module } from '@nestjs/common';
import { AuditLogsService } from './audit-logs.service';
import { DataKeyService } from './data-keys.service';
import { DocumentHasher } from './document-hasher';
import { InvitationsController, MembersController } from './members.controller';
import { InvitationsService, MembersService } from './members.service';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

/** Organizações, equipe, papéis e auditoria (S2; RBAC). */
@Module({
  controllers: [OrganizationsController, MembersController, InvitationsController, RolesController],
  providers: [
    DataKeyService,
    DocumentHasher,
    OrganizationsService,
    MembersService,
    InvitationsService,
    RolesService,
    AuditLogsService,
  ],
  exports: [DataKeyService, DocumentHasher],
})
export class OrganizationsModule {}
