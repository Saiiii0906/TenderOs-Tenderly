import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, IsUUID, Matches, MinLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'officer@northstar.dev' })
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(1)
  password!: string;

  @ApiPropertyOptional({ example: '123456' })
  @IsOptional()
  @IsString()
  totpCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  recoveryCode?: string;
}

export class RefreshSessionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  activeMembershipId?: string;
}

export class VerifyMfaDto {
  @ApiProperty({ example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'TOTP code must be a 6-digit numeric token.' })
  totpCode!: string;
}

export class DisableMfaDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  currentPassword!: string;

  @ApiPropertyOptional({ example: '123456' })
  @IsOptional()
  @IsString()
  totpCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  recoveryCode?: string;
}

export class RequestPasswordResetDto {
  @ApiProperty({ example: 'officer@northstar.dev' })
  @IsEmail()
  email!: string;
}

export class ConfirmPasswordResetDto {
  @ApiProperty()
  @IsString()
  @MinLength(16)
  token!: string;

  @ApiProperty({ minLength: 12 })
  @IsString()
  @MinLength(12)
  newPassword!: string;
}
