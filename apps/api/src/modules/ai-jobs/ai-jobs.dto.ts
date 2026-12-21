import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AiJobType } from '@prisma/client';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { TrimString } from '../../common/decorators/trim.decorator';

export class RequestAiJobDto {
  @ApiProperty({ enum: AiJobType })
  @IsEnum(AiJobType)
  jobType!: AiJobType;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  tenderId!: string;

  @ApiPropertyOptional({ example: 1, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  tenderVersionNumber?: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  tenderVersionId?: string;

  @ApiPropertyOptional({ minLength: 8, maxLength: 128 })
  @IsOptional()
  @TrimString()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey?: string;
}

export class ReviewAiJobDto {
  @ApiProperty({ enum: ['APPROVED', 'OVERRIDDEN'] })
  @IsIn(['APPROVED', 'OVERRIDDEN'])
  reviewStatus!: 'APPROVED' | 'OVERRIDDEN';

  @ApiPropertyOptional({ maxLength: 1500 })
  @IsOptional()
  @TrimString()
  @IsString()
  @MaxLength(1500)
  reviewNotes?: string;
}
