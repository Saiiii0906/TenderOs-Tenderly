import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { TrimString } from '../../common/decorators/trim.decorator';

export class RecommendAwardDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  winningProposalId!: string;

  @ApiProperty({ example: '2180000.00' })
  @TrimString()
  @IsString()
  @Matches(/^\d{1,16}(\.\d{1,2})?$/, {
    message: 'awardAmount must be a non-negative decimal up to 16 integer and 2 fractional digits.',
  })
  awardAmount!: string;

  @ApiProperty({ example: 'USD' })
  @TrimString()
  @IsString()
  @Length(3, 3)
  currency!: string;

  @ApiProperty({ minLength: 10, maxLength: 2000 })
  @TrimString()
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  rationale!: string;

  @ApiPropertyOptional({ minLength: 30, maxLength: 2000 })
  @IsOptional()
  @TrimString()
  @IsString()
  @MaxLength(2000)
  overrideJustification?: string;
}

export class ApproveAwardDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  decision!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @TrimString()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

export class PublishAwardDto {
  @ApiProperty({ minLength: 10, maxLength: 2000 })
  @TrimString()
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  publicSummary!: string;
}

export class RevokeAwardDto {
  @ApiProperty({ minLength: 20, maxLength: 2000 })
  @TrimString()
  @IsString()
  @MinLength(20)
  @MaxLength(2000)
  reason!: string;
}
