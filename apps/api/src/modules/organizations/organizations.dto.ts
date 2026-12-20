import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AwardApprovalMode, OrgStatus, OrgType, RoleType } from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
  MinLength,
} from 'class-validator';

export class RegisterOrganizationDto {
  @ApiProperty({ example: 'Solaris Grid Infrastructure LLC' })
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiProperty({ enum: OrgType })
  @IsEnum(OrgType)
  orgType!: OrgType;

  @ApiProperty({ example: 'EIN-77-1234567' })
  @IsString()
  @MinLength(3)
  registrationNumber!: string;

  @ApiProperty({ example: 'US' })
  @IsString()
  @Length(2, 2)
  countryCode!: string;

  @ApiProperty({ example: 'admin@solarisgrid.dev' })
  @IsEmail()
  adminEmail!: string;

  @ApiProperty({ example: 'Maya Lin' })
  @IsString()
  @MinLength(2)
  adminFullName!: string;

  @ApiPropertyOptional({ minLength: 12 })
  @IsOptional()
  @IsString()
  @MinLength(12)
  adminPassword?: string;
}

export class UpdateOrgStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED', 'REJECTED'] })
  @IsEnum(['ACTIVE', 'SUSPENDED', 'REJECTED'])
  status!: Extract<OrgStatus, 'ACTIVE' | 'SUSPENDED' | 'REJECTED'>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class UpdateOrgSettingsDto {
  @ApiPropertyOptional({ enum: AwardApprovalMode })
  @IsOptional()
  @IsEnum(AwardApprovalMode)
  awardApprovalMode?: AwardApprovalMode;

  @ApiPropertyOptional({ minimum: 24, maximum: 720 })
  @IsOptional()
  @IsInt()
  @Min(24)
  @Max(720)
  amendmentExtensionHours?: number;
}

export class InviteMemberDto {
  @ApiProperty({ example: 'new.officer@northstar.dev' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'Alex Rivera' })
  @IsString()
  @MinLength(2)
  fullName!: string;

  @ApiProperty({ enum: RoleType })
  @IsEnum(RoleType)
  role!: RoleType;
}

export class UpdateMemberRoleDto {
  @ApiProperty({ enum: RoleType })
  @IsEnum(RoleType)
  role!: RoleType;
}
