import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  Public,
  RequestWithPrincipal,
  RequireActiveOrg,
  Roles,
} from '../../common/decorators/auth.decorators';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import {
  InviteMemberDto,
  RegisterOrganizationDto,
  UpdateMemberRoleDto,
  UpdateOrgSettingsDto,
  UpdateOrgStatusDto,
} from './organizations.dto';
import { OrganizationsService } from './organizations.service';

@ApiTags('Organizations & Memberships')
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly orgsService: OrganizationsService) {}

  @Public()
  @Post()
  @ApiOperation({ summary: 'Submit organization onboarding application' })
  async registerOrganization(
    @Body() dto: RegisterOrganizationDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.orgsService.registerOrganization(dto, req.requestId ?? 'unknown');
  }

  @Get()
  @ApiBearerAuth()
  @Roles('PLATFORM_ADMIN', 'ORG_ADMIN', 'PROCUREMENT_OFFICER', 'EVALUATOR', 'VENDOR')
  @ApiOperation({ summary: 'List authorized organizations (Platform Admin sees onboarding queue)' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async listOrganizations(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.orgsService.listOrganizations(principal, {
      status,
      q,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Public()
  @Get('directory/buyers')
  @ApiOperation({ summary: 'Public active Buyer organization directory for catalog filtering' })
  async listPublicBuyers() {
    return this.orgsService.listPublicBuyers();
  }

  @Get(':orgId')
  @ApiBearerAuth()
  @Roles('PLATFORM_ADMIN', 'ORG_ADMIN', 'PROCUREMENT_OFFICER', 'EVALUATOR', 'VENDOR')
  @ApiOperation({ summary: 'Get organization details within authorized tenant scope' })
  async getOrganization(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('orgId', new ParseUUIDPipe()) orgId: string,
  ) {
    return this.orgsService.getOrganization(principal, orgId);
  }

  @Patch(':orgId/status')
  @ApiBearerAuth()
  @Roles('PLATFORM_ADMIN')
  @ApiOperation({ summary: 'Approve, suspend, or reject organization onboarding (Platform Admin)' })
  async updateStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('orgId', new ParseUUIDPipe()) orgId: string,
    @Body() dto: UpdateOrgStatusDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.orgsService.updateStatus(principal, orgId, dto, req.requestId ?? 'unknown');
  }

  @Patch(':orgId/settings')
  @ApiBearerAuth()
  @RequireActiveOrg()
  @Roles('ORG_ADMIN')
  @ApiOperation({ summary: 'Update own organization governance settings' })
  async updateSettings(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('orgId', new ParseUUIDPipe()) orgId: string,
    @Body() dto: UpdateOrgSettingsDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.orgsService.updateSettings(principal, orgId, dto, req.requestId ?? 'unknown');
  }

  @Get(':orgId/memberships')
  @ApiBearerAuth()
  @RequireActiveOrg()
  @Roles('ORG_ADMIN', 'PROCUREMENT_OFFICER')
  @ApiOperation({ summary: 'List memberships for authorized organization' })
  async listMemberships(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('orgId', new ParseUUIDPipe()) orgId: string,
  ) {
    return this.orgsService.listMemberships(principal, orgId);
  }

  @Post(':orgId/memberships')
  @ApiBearerAuth()
  @RequireActiveOrg()
  @Roles('ORG_ADMIN')
  @ApiOperation({ summary: 'Invite member with orgType-validated role' })
  async inviteMember(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('orgId', new ParseUUIDPipe()) orgId: string,
    @Body() dto: InviteMemberDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.orgsService.inviteMember(principal, orgId, dto, req.requestId ?? 'unknown');
  }

  @Patch(':orgId/memberships/:membershipId/role')
  @ApiBearerAuth()
  @RequireActiveOrg()
  @Roles('ORG_ADMIN')
  @ApiOperation({ summary: 'Reassign member role within same organization' })
  async updateMemberRole(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('orgId', new ParseUUIDPipe()) orgId: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Body() dto: UpdateMemberRoleDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.orgsService.updateMemberRole(
      principal,
      orgId,
      membershipId,
      dto,
      req.requestId ?? 'unknown',
    );
  }

  @Delete(':orgId/memberships/:membershipId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @RequireActiveOrg()
  @Roles('ORG_ADMIN')
  @ApiOperation({ summary: 'Deactivate organization member and revoke their sessions' })
  async deactivateMember(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('orgId', new ParseUUIDPipe()) orgId: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Req() req: RequestWithPrincipal,
  ) {
    await this.orgsService.deactivateMember(
      principal,
      orgId,
      membershipId,
      req.requestId ?? 'unknown',
    );
  }
}
