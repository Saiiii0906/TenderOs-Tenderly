import {
  Body,
  Controller,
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
  RequestWithPrincipal,
  RequireActiveOrg,
  Roles,
} from '../../common/decorators/auth.decorators';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { OpenEnvelopeDto, QualifyTechnicalDto } from './envelope-opening.dto';
import { EnvelopeOpeningService } from './envelope-opening.service';

@ApiTags('Envelope Opening')
@ApiBearerAuth()
@DenyPlatformAdmin()
@RequireActiveOrg()
@Roles('PROCUREMENT_OFFICER')
@Controller('tenders/:tenderId/envelopes')
export class EnvelopeOpeningController {
  constructor(private readonly openingService: EnvelopeOpeningService) {}

  @Post('open-combined')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Open Single-Envelope combined proposals after scheduled opening time' })
  openCombined(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: OpenEnvelopeDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.openingService.openCombined(principal, tenderId, dto, req.requestId ?? 'unknown');
  }

  @Post('open-technical')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Open Cover 1 Technical envelopes only (Cover 2 remains sealed)' })
  openTechnical(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: OpenEnvelopeDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.openingService.openTechnical(principal, tenderId, dto, req.requestId ?? 'unknown');
  }

  @Post('qualify-technical')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Record & lock Technical Qualification after all active non-recused evaluators submit scores',
  })
  qualifyTechnical(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: QualifyTechnicalDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.openingService.qualifyTechnical(
      principal,
      tenderId,
      dto,
      req.requestId ?? 'unknown',
    );
  }

  @Post('open-financial')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Unlock Cover 2 Financial envelopes strictly for TECH_QUALIFIED proposals & compute L1/QCBS rankings',
  })
  openFinancial(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('tenderId', new ParseUUIDPipe()) tenderId: string,
    @Body() dto: OpenEnvelopeDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.openingService.openFinancial(principal, tenderId, dto, req.requestId ?? 'unknown');
  }
}
