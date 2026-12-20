import {
  Body,
  Controller,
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
  DenyPlatformAdmin,
  OptionalUser,
  Public,
  RequestWithPrincipal,
  RequireActiveOrg,
  Roles,
} from '../../common/decorators/auth.decorators';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import {
  AmendTenderDto,
  CancelTenderDto,
  CreateTenderDraftDto,
  UpdateTenderDraftDto,
} from './tenders.dto';
import { TendersService } from './tenders.service';

@ApiTags('Tenders & Amendments')
@Controller('tenders')
export class TendersController {
  constructor(private readonly tendersService: TendersService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary:
      'Public catalog search/filter/pagination, or owning Buyer organization tenders via ?scope=org',
  })
  @ApiQuery({ name: 'scope', required: false, enum: ['public', 'org'] })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'buyerOrgId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'closingBefore', required: false })
  @ApiQuery({ name: 'sortBy', required: false })
  @ApiQuery({ name: 'sortOrder', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async listTenders(
    @OptionalUser() principal: AuthenticatedPrincipal | undefined,
    @Req() req: RequestWithPrincipal,
    @Query('scope') scope?: string,
    @Query('q') q?: string,
    @Query('category') category?: string,
    @Query('buyerOrgId') buyerOrgId?: string,
    @Query('status') status?: string,
    @Query('closingBefore') closingBefore?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedPage = page !== undefined ? Number(page) : undefined;
    const parsedLimit = limit !== undefined ? Number(limit) : undefined;
    return this.tendersService.listTenders(
      principal,
      {
        scope,
        q,
        category,
        buyerOrgId,
        status,
        closingBefore,
        sortBy,
        sortOrder,
        page: parsedPage !== undefined && Number.isInteger(parsedPage) ? parsedPage : undefined,
        limit: parsedLimit !== undefined && Number.isInteger(parsedLimit) ? parsedLimit : undefined,
      },
      req.requestId ?? 'unknown',
    );
  }

  @Public()
  @Get(':tenderId')
  @ApiOperation({
    summary:
      'Retrieve published tender details publicly, or owning Buyer draft tender with anti-enumeration',
  })
  async getTender(
    @OptionalUser() principal: AuthenticatedPrincipal | undefined,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.tendersService.getTenderById(tenderId, principal, req.requestId ?? 'unknown');
  }

  @Post()
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER')
  @ApiOperation({ summary: 'Create a new Tender in DRAFT state with v0 specification' })
  async createDraft(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: CreateTenderDraftDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.tendersService.createDraft(principal, dto, req.requestId ?? 'unknown');
  }

  @Patch(':tenderId')
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER')
  @ApiOperation({ summary: 'Update own Buyer DRAFT tender specification' })
  async updateDraft(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: UpdateTenderDraftDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.tendersService.updateDraft(principal, tenderId, dto, req.requestId ?? 'unknown');
  }

  @Post(':tenderId/publish')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER')
  @ApiOperation({
    summary:
      'Validate deadlines, 100% criteria weights, and scanned AVAILABLE docs, then publish v1',
  })
  async publishTender(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.tendersService.publish(principal, tenderId, req.requestId ?? 'unknown');
  }

  @Post(':tenderId/amendments')
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER')
  @ApiOperation({
    summary:
      'Create immutable TenderVersion amendment under row lock with optimistic version + 72h rule',
  })
  async amendTender(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: AmendTenderDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.tendersService.amend(principal, tenderId, dto, req.requestId ?? 'unknown');
  }

  @Post(':tenderId/close-submissions')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER')
  @ApiOperation({
    summary: 'Transition PUBLISHED -> SUBMISSION_CLOSED after authoritative UTC cutoff',
  })
  async closeSubmissions(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.tendersService.closeSubmissions(principal, tenderId, req.requestId ?? 'unknown');
  }

  @Post(':tenderId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER', 'ORG_ADMIN')
  @ApiOperation({
    summary: 'Cancel tender with mandatory >=20 char reason and vendor outbox alert',
  })
  async cancelTender(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: CancelTenderDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.tendersService.cancel(principal, tenderId, dto, req.requestId ?? 'unknown');
  }
}
