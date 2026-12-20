import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { TrimString } from '../../common/decorators/trim.decorator';

export class CreateProposalDraftDto {
  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  acknowledgedTenderVersion!: number;
}

export class UpdateProposalDraftDto {
  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  acknowledgedTenderVersion!: number;

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  cover1FileIds!: string[];

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  cover2FileIds!: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @TrimString()
  @IsString()
  @MaxLength(20000)
  technicalNarrative?: string;

  @ApiPropertyOptional({ example: '4850000.00' })
  @IsOptional()
  @TrimString()
  @IsString()
  @Matches(/^\d{1,16}(\.\d{1,2})?$/, {
    message: 'financialTotal must be a positive decimal up to 16 integer and 2 fractional digits.',
  })
  financialTotal?: string;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @TrimString()
  @IsString()
  @Length(3, 3)
  currency?: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  lockVersion!: number;
}

export class SubmitProposalDto {
  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  acknowledgedTenderVersion!: number;

  @ApiPropertyOptional({ minLength: 8, maxLength: 128 })
  @IsOptional()
  @TrimString()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey?: string;
}

export class WithdrawProposalDto {
  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @TrimString()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}
