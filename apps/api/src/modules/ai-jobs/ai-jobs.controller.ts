import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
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
import { RequestAiJobDto, ReviewAiJobDto } from './ai-jobs.dto';
import { AiJobsService } from './ai-jobs.service';

@ApiTags('AI Document Intelligence')
@Controller()
export class AiJobsController {
  constructor(private readonly aiJobsService: AiJobsService) {}

  @Public()
  @Get('tenders/:tenderId/ai-jobs')
  @ApiOperation({
    summary:
      'List authorized AI jobs for a tender (Public sees completed public summaries; Platform Admin denied)',
  })
  listForTender(
    @OptionalUser() principal: AuthenticatedPrincipal | undefined,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.aiJobsService.listJobsForTender(principal, tenderId, req.requestId ?? 'unknown');
  }

  @Post('ai/jobs')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER', 'ORG_ADMIN', 'EVALUATOR', 'VENDOR')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Queue AI summarization, eligibility extraction, or confidential proposal comparison job',
  })
  requestJob(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: RequestAiJobDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.aiJobsService.requestJob(
      principal,
      dto,
      idempotencyKey,
      req.requestId ?? 'unknown',
    );
  }

  @Get('ai/jobs/:jobId')
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER', 'ORG_ADMIN', 'EVALUATOR', 'VENDOR')
  @ApiOperation({
    summary: 'Fetch AI job status, structured result, and grounded source evidences',
  })
  getJob(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('jobId', new ParseUUIDPipe()) jobId: string,
  ) {
    return this.aiJobsService.getJob(principal, jobId);
  }

  @Patch('ai/jobs/:jobId/review')
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER', 'EVALUATOR')
  @ApiOperation({
    summary: 'Record mandatory human APPROVED or OVERRIDDEN decision on AI findings',
  })
  reviewJob(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('jobId', new ParseUUIDPipe()) jobId: string,
    @Body() dto: ReviewAiJobDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.aiJobsService.reviewJob(principal, jobId, dto, req.requestId ?? 'unknown');
  }
}
