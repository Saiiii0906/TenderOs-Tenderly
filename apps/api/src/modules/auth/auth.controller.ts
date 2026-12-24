import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { CurrentUser, Public, RequestWithPrincipal } from '../../common/decorators/auth.decorators';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { sha256Hex } from '../../common/utilities/crypto.util';
import {
  ConfirmPasswordResetDto,
  DisableMfaDto,
  LoginDto,
  RefreshSessionDto,
  RequestPasswordResetDto,
  VerifyMfaDto,
} from './auth.dto';
import { AuthService, AuthSessionBundle } from './auth.service';

@ApiTags('Authentication & Sessions')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  private setAuthCookies(req: RequestWithPrincipal, res: Response, bundle: AuthSessionBundle): void {
    const secure = Boolean(req.secure) || this.configService.get<boolean>('COOKIE_SECURE', false);
    const common = {
      secure,
      sameSite: 'lax' as const,
      path: '/api/v1',
    };
    res.cookie('tenderly_access', bundle.accessToken, {
      ...common,
      httpOnly: true,
      maxAge: 15 * 60 * 1000,
    });
    res.cookie('tenderly_refresh', bundle.refreshToken, {
      ...common,
      httpOnly: true,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    // Readable CSRF double-submit token for browser X-CSRF-Token header
    res.cookie('tenderly_csrf', bundle.csrfToken, {
      secure,
      sameSite: 'lax' as const,
      path: '/',
      httpOnly: false,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }

  private clearAuthCookies(req: RequestWithPrincipal, res: Response): void {
    const secure = Boolean(req.secure) || this.configService.get<boolean>('COOKIE_SECURE', false);
    res.clearCookie('tenderly_access', {
      path: '/api/v1',
      httpOnly: true,
      secure,
      sameSite: 'lax',
    });
    res.clearCookie('tenderly_refresh', {
      path: '/api/v1',
      httpOnly: true,
      secure,
      sameSite: 'lax',
    });
    res.clearCookie('tenderly_csrf', { path: '/', httpOnly: false, secure, sameSite: 'lax' });
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Authenticate credentials + optional TOTP MFA and set HttpOnly cookies',
  })
  async login(
    @Body() dto: LoginDto,
    @Req() req: RequestWithPrincipal,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ipHash = sha256Hex(req.ip ?? 'unknown');
    const userAgent = req.header('user-agent') ?? 'Web Browser';
    const bundle = await this.authService.login(dto, {
      ipHash,
      userAgent,
      requestId: req.requestId ?? 'unknown',
    });
    this.setAuthCookies(req, res, bundle);
    return bundle.payload;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotate refresh token and optionally switch active organization context',
  })
  async refresh(
    @Body() dto: RefreshSessionDto,
    @Req() req: RequestWithPrincipal,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rawRefresh =
      typeof req.cookies?.tenderly_refresh === 'string' ? req.cookies.tenderly_refresh : undefined;
    const bundle = await this.authService.refresh(rawRefresh, dto, req.requestId ?? 'unknown');
    this.setAuthCookies(req, res, bundle);
    return bundle.payload;
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke active session and clear authentication cookies' })
  async logout(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() req: RequestWithPrincipal,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.logout(principal, req.requestId ?? 'unknown');
    this.clearAuthCookies(req, res);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get authenticated user identity and active memberships' })
  async getMe(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.authService.getMe(principal);
  }

  @Get('sessions')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List active sessions for current user' })
  async listSessions(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.authService.listSessions(principal);
  }

  @Delete('sessions/:sessionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke own session or own organization member session' })
  async revokeSession(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
    @Req() req: RequestWithPrincipal,
  ) {
    await this.authService.revokeSession(principal, sessionId, req.requestId ?? 'unknown');
  }

  @Post('mfa/enroll')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Generate TOTP MFA secret and single-use recovery codes' })
  async enrollMfa(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.authService.enrollMfa(principal);
  }

  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Verify TOTP code and enable MFA on user account' })
  async verifyMfa(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: VerifyMfaDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.authService.verifyAndEnableMfa(principal, dto, req.requestId ?? 'unknown');
  }

  @Post('mfa/disable')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Disable TOTP MFA with password + TOTP/recovery verification' })
  async disableMfa(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: DisableMfaDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.authService.disableMfa(principal, dto, req.requestId ?? 'unknown');
  }

  @Public()
  @Post('password-reset/request')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Dispatch single-use password reset link via local SMTP/Mailpit' })
  async requestPasswordReset(
    @Body() dto: RequestPasswordResetDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.authService.requestPasswordReset(dto, req.requestId ?? 'unknown');
  }

  @Public()
  @Post('password-reset/confirm')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Confirm password reset token and revoke all existing sessions' })
  async confirmPasswordReset(
    @Body() dto: ConfirmPasswordResetDto,
    @Req() req: RequestWithPrincipal,
  ) {
    return this.authService.confirmPasswordReset(dto, req.requestId ?? 'unknown');
  }
}
