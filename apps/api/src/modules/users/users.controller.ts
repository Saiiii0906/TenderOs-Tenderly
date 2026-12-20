import { Body, Controller, Get, NotFoundException, Patch, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentUser, RequestWithPrincipal } from '../../common/decorators/auth.decorators';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

class UpdateMyProfileDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 120 })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName!: string;
}

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  @Get('me')
  @ApiOperation({ summary: 'Get authenticated user profile fields' })
  async getProfile(@CurrentUser() principal: AuthenticatedPrincipal) {
    const user = await this.prisma.user.findUnique({
      where: { id: principal.userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        status: true,
        mfaEnabled: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });
    if (!user) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'User not found.' });
    }
    return user;
  }

  @Patch('me')
  @ApiOperation({ summary: 'Update allowed current user profile fields' })
  async updateProfile(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: UpdateMyProfileDto,
    @Req() req: RequestWithPrincipal,
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: principal.userId },
        data: { fullName: dto.fullName.trim() },
        select: {
          id: true,
          email: true,
          fullName: true,
          status: true,
          mfaEnabled: true,
          lastLoginAt: true,
        },
      });
      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'SYSTEM',
          organizationId: principal.activeOrgId,
          action: 'USER_PROFILE_UPDATED',
          resourceType: 'User',
          resourceId: user.id,
          requestId: req.requestId ?? 'unknown',
          metadataJson: { summary: 'Updated user display name' },
        },
        tx,
      );
      return user;
    });
    return updated;
  }
}
