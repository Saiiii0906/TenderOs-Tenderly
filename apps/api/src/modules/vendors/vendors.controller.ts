import { Body, Controller, ForbiddenException, Get, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import {
  CurrentUser,
  DenyPlatformAdmin,
  RequestWithPrincipal,
  RequireActiveOrg,
  Roles,
} from '../../common/decorators/auth.decorators';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionService } from '../../infrastructure/transactions/transaction.service';
import { AuditService } from '../audit/audit.service';

class UpdateVendorProfileDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  categories?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  summary?: string;

  @ApiPropertyOptional({ example: '12500000.00' })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/, {
    message: 'annualTurnover must be a valid non-negative decimal string.',
  })
  annualTurnover?: string;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;
}

@ApiTags('Vendors')
@ApiBearerAuth()
@DenyPlatformAdmin()
@Controller('vendors')
export class VendorsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly txService: TransactionService,
    private readonly auditService: AuditService,
  ) {}

  private assertVendorOrg(principal: AuthenticatedPrincipal): string {
    if (!principal.activeOrgId || principal.activeOrgType !== 'VENDOR') {
      throw new ForbiddenException({
        errorCode: 'NOT_VENDOR_ORG',
        message: 'Only active Vendor organizations may access vendor profile and vault.',
      });
    }
    return principal.activeOrgId;
  }

  @Get('profile')
  @RequireActiveOrg()
  @Roles('VENDOR', 'ORG_ADMIN')
  @ApiOperation({ summary: 'Get authenticated vendor profile and compliance vault files' })
  async getProfile(@CurrentUser() principal: AuthenticatedPrincipal) {
    const orgId = this.assertVendorOrg(principal);

    const [profile, vaultFiles] = await Promise.all([
      this.prisma.vendorProfile.findUnique({ where: { organizationId: orgId } }),
      this.prisma.storedFile.findMany({
        where: { organizationId: orgId, visibilityScope: 'VENDOR_VAULT' },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      profile: {
        organizationId: orgId,
        categories: profile?.categories ?? [],
        summary: profile?.summary ?? '',
        annualTurnover: profile?.annualTurnover ? profile.annualTurnover.toString() : '0.00',
        currency: profile?.currency ?? 'USD',
        contactEmail: principal.email,
        contactPhone: '',
        complianceVerified: profile?.complianceVerified ?? false,
      },
      vaultFiles: vaultFiles.map((f) => ({
        id: f.id,
        organizationId: f.organizationId,
        originalFilename: f.originalFilename,
        declaredMime: f.declaredMime,
        byteSize: Number(f.byteSize),
        status: f.status,
        visibilityScope: f.visibilityScope,
        sha256Checksum: f.sha256Checksum ?? undefined,
        s3VersionId: f.s3VersionId ?? undefined,
        expiresAt: f.expiresAt?.toISOString(),
        rejectionReason: f.rejectionReason ?? undefined,
        createdAt: f.createdAt.toISOString(),
      })),
    };
  }

  @Put('profile')
  @RequireActiveOrg()
  @Roles('VENDOR', 'ORG_ADMIN')
  @ApiOperation({ summary: 'Update authenticated vendor capabilities and turnover profile' })
  async updateProfile(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: UpdateVendorProfileDto,
    @Req() req: RequestWithPrincipal,
  ) {
    const orgId = this.assertVendorOrg(principal);

    const saved = await this.txService.withTenantTransaction(orgId, async (tx) => {
      const profile = await tx.vendorProfile.upsert({
        where: { organizationId: orgId },
        update: {
          ...(dto.categories !== undefined ? { categories: dto.categories } : {}),
          ...(dto.summary !== undefined ? { summary: dto.summary } : {}),
          ...(dto.annualTurnover !== undefined ? { annualTurnover: dto.annualTurnover } : {}),
          ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
        },
        create: {
          organizationId: orgId,
          categories: dto.categories ?? [],
          summary: dto.summary ?? '',
          annualTurnover: dto.annualTurnover ?? null,
          currency: dto.currency ?? 'USD',
          complianceVerified: false,
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'VENDOR',
          organizationId: orgId,
          action: 'VENDOR_PROFILE_UPDATED',
          resourceType: 'VendorProfile',
          resourceId: profile.id,
          requestId: req.requestId ?? 'unknown',
          metadataJson: { summary: 'Updated vendor capability profile' },
        },
        tx,
      );

      return profile;
    });

    return {
      organizationId: orgId,
      categories: saved.categories,
      summary: saved.summary ?? '',
      annualTurnover: saved.annualTurnover ? saved.annualTurnover.toString() : '0.00',
      currency: saved.currency ?? 'USD',
      contactEmail: principal.email,
      contactPhone: '',
      complianceVerified: saved.complianceVerified,
    };
  }
}
