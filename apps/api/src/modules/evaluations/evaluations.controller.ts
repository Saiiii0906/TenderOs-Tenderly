import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  DenyPlatformAdmin,
  RequestWithPrincipal,
  RequireActiveOrg,
  Roles,
} from '../../common/decorators/auth.decorators';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AssignEvaluatorDto, DeclareCoiDto, SubmitScoresDto } from './evaluations.dto';
import { EvaluationsService } from './evaluations.service';

@ApiTags('Evaluations & Scoring')
@ApiBearerAuth()
@DenyPlatformAdmin()
@RequireActiveOrg()
@Controller('tenders/:tenderId')
export class EvaluationsController {
  constructor(private readonly evaluationsService: EvaluationsService) {}

  @Get('evaluation')
  @Roles('PROCUREMENT_OFFICER', 'ORG_ADMIN', 'EVALUATOR')
  @ApiOperation({
    summary: 'Retrieve authorized evaluation workspace, COI state, scores, and rankings',
  })
  getEvaluation(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
  ) {
    return this.evaluationsService.getEvaluation(principal, tenderId);
  }

  @Get('comparison')
  @Roles('PROCUREMENT_OFFICER', 'ORG_ADMIN', 'EVALUATOR')
  @ApiOperation({ summary: 'Retrieve blinded side-by-side proposal comparison & rankings' })
  getComparison(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
  ) {
    return this.evaluationsService.getEvaluation(principal, tenderId);
  }

  @Post('evaluators')
  @Roles('PROCUREMENT_OFFICER')
  @ApiOperation({ summary: 'Assign an organization Evaluator membership to tender evaluation' })
  assignEvaluator(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: AssignEvaluatorDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.evaluationsService.assignEvaluator(
      principal,
      tenderId,
      dto,
      req.requestId ?? 'unknown',
    );
  }

  @Post('coi-declaration')
  @Roles('EVALUATOR')
  @ApiOperation({
    summary: 'Submit immutable Conflict of Interest declaration (clears or permanently recuses)',
  })
  declareCoi(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: DeclareCoiDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.evaluationsService.declareCoi(principal, tenderId, dto, req.requestId ?? 'unknown');
  }

  @Put('proposals/:proposalId/scores')
  @Roles('EVALUATOR')
  @ApiOperation({
    summary: 'Save draft or submit final technical evaluation scores for an opened proposal',
  })
  submitScores(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
    @Body() dto: SubmitScoresDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.evaluationsService.submitScores(
      principal,
      tenderId,
      proposalId,
      dto,
      req.requestId ?? 'unknown',
    );
  }
}
