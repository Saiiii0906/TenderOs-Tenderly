import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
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
import { ApproveAwardDto, PublishAwardDto, RecommendAwardDto, RevokeAwardDto } from './awards.dto';
import { AwardsService } from './awards.service';

@ApiTags('Awards & Public Notices')
@Controller('tenders/:tenderId')
export class AwardsController {
  constructor(private readonly awardsService: AwardsService) {}

  @Public()
  @Get('award')
  @ApiOperation({
    summary:
      'Retrieve published Public Award Notice (public) or internal Award workflow state (owning Buyer)',
  })
  getAward(
    @OptionalUser() principal: AuthenticatedPrincipal | undefined,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
  ) {
    return this.awardsService.getAward(principal, tenderId);
  }

  @Post('awards')
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER')
  @ApiOperation({
    summary: 'Recommend winning proposal with rationale & override justification where required',
  })
  recommend(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: RecommendAwardDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.awardsService.recommend(principal, tenderId, dto, req.requestId ?? 'unknown');
  }

  @Post('awards/:awardId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER', 'ORG_ADMIN')
  @ApiOperation({
    summary: 'Approve or reject recommended award enforcing SINGLE_OFFICER vs DUAL_APPROVAL SoD',
  })
  approve(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Param('awardId', new ParseUUIDPipe()) awardId: string,
    @Body() dto: ApproveAwardDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.awardsService.approve(
      principal,
      tenderId,
      awardId,
      dto,
      req.requestId ?? 'unknown',
    );
  }

  @Post('awards/:awardId/publish')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER')
  @ApiOperation({ summary: 'Publish approved award notice & transition tender to AWARDED' })
  publish(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Param('awardId', new ParseUUIDPipe()) awardId: string,
    @Body() dto: PublishAwardDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.awardsService.publish(
      principal,
      tenderId,
      awardId,
      dto,
      req.requestId ?? 'unknown',
    );
  }

  @Post('awards/:awardId/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @DenyPlatformAdmin()
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER', 'ORG_ADMIN')
  @ApiOperation({ summary: 'Revoke recommended/approved/published award with mandatory reason' })
  revoke(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Param('awardId', new ParseUUIDPipe()) awardId: string,
    @Body() dto: RevokeAwardDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.awardsService.revoke(principal, tenderId, awardId, dto, req.requestId ?? 'unknown');
  }
}
