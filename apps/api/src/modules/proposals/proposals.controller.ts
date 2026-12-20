import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  DenyPlatformAdmin,
  RequestWithPrincipal,
  RequireActiveOrg,
  Roles,
} from '../../common/decorators/auth.decorators';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import {
  CreateProposalDraftDto,
  SubmitProposalDto,
  UpdateProposalDraftDto,
  WithdrawProposalDto,
} from './proposals.dto';
import { ProposalsService } from './proposals.service';

@ApiTags('Proposals')
@ApiBearerAuth()
@DenyPlatformAdmin()
@RequireActiveOrg()
@Controller('proposals')
export class ProposalsDirectoryController {
  constructor(private readonly proposalsService: ProposalsService) {}

  @Get('mine')
  @Roles('VENDOR')
  @ApiOperation({ summary: 'List all proposals owned by the active Vendor organization' })
  listMine(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.proposalsService.listVendorProposals(principal);
  }
}

@ApiTags('Proposals')
@ApiBearerAuth()
@DenyPlatformAdmin()
@RequireActiveOrg()
@Controller('tenders/:tenderId/proposals')
export class ProposalsController {
  constructor(private readonly proposalsService: ProposalsService) {}

  @Get('mine')
  @Roles('VENDOR')
  @ApiOperation({ summary: 'Retrieve active or latest withdrawn Vendor proposal for a tender' })
  getMyProposal(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
  ) {
    return this.proposalsService.getMyProposal(principal, tenderId);
  }

  @Post()
  @Roles('VENDOR')
  @ApiOperation({ summary: 'Create a sealed proposal draft acknowledging tender version' })
  createDraft(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: CreateProposalDraftDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.proposalsService.createDraft(principal, tenderId, dto, req.requestId ?? 'unknown');
  }

  @Put(':proposalId')
  @Roles('VENDOR')
  @ApiOperation({ summary: 'Update draft proposal attachments & quote with optimistic lock check' })
  updateDraft(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
    @Body() dto: UpdateProposalDraftDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.proposalsService.updateDraft(
      principal,
      tenderId,
      proposalId,
      dto,
      req.requestId ?? 'unknown',
    );
  }

  @Post(':proposalId/submit')
  @Roles('VENDOR')
  @ApiOperation({
    summary:
      'Atomically submit binding proposal using server clock_timestamp() and Idempotency-Key',
  })
  submit(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
    @Body() dto: SubmitProposalDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.proposalsService.submit(
      principal,
      tenderId,
      proposalId,
      dto,
      idempotencyKey,
      req.requestId ?? 'unknown',
    );
  }

  @Post(':proposalId/withdraw')
  @HttpCode(HttpStatus.OK)
  @Roles('VENDOR')
  @ApiOperation({ summary: 'Withdraw submitted proposal prior to closing deadline' })
  withdraw(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
    @Body() dto: WithdrawProposalDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.proposalsService.withdraw(
      principal,
      tenderId,
      proposalId,
      dto,
      req.requestId ?? 'unknown',
    );
  }

  @Get(':proposalId/receipt')
  @Roles('VENDOR', 'PROCUREMENT_OFFICER')
  @ApiOperation({
    summary: 'Retrieve immutable submission receipt for authorized Vendor or post-opening Officer',
  })
  getReceipt(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
  ) {
    return this.proposalsService.getSubmissionReceipt(principal, tenderId, proposalId);
  }
}
