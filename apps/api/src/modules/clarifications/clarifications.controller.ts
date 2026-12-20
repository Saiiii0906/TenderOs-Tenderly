import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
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
  AnswerClarificationDto,
  ClarificationsService,
  SubmitClarificationDto,
} from './clarifications.service';

@ApiTags('Clarifications Q&A')
@Controller('tenders/:tenderId/clarifications')
export class ClarificationsController {
  constructor(private readonly clarificationsService: ClarificationsService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary:
      'List official published Q&A publicly (anonymized Vendor Query #N; Buyer Officer sees PENDING)',
  })
  async listClarifications(
    @OptionalUser() principal: AuthenticatedPrincipal | undefined,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.clarificationsService.listForTender(
      tenderId,
      principal,
      req.requestId ?? 'unknown',
    );
  }

  @Post()
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('VENDOR')
  @ApiOperation({ summary: 'Submit pre-bid vendor clarification question before cutoff' })
  async submitClarification(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: SubmitClarificationDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.clarificationsService.submitQuestion(
      principal,
      tenderId,
      dto,
      req.requestId ?? 'unknown',
    );
  }

  @Post(':questionId/answer')
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER')
  @ApiOperation({ summary: 'Publish official answer to clarification query and notify vendors' })
  async answerClarification(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Param('questionId', new ParseUUIDPipe()) questionId: string,
    @Body() dto: AnswerClarificationDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.clarificationsService.publishAnswer(
      principal,
      tenderId,
      questionId,
      dto,
      req.requestId ?? 'unknown',
    );
  }
}
