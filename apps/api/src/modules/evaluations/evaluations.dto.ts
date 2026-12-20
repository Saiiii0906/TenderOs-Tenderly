import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { TrimString } from '../../common/decorators/trim.decorator';

export class AssignEvaluatorDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  membershipId!: string;

  @ApiPropertyOptional({ enum: ['ALL', 'TECHNICAL', 'FINANCIAL'] })
  @IsOptional()
  @IsIn(['ALL', 'TECHNICAL', 'FINANCIAL'])
  scope?: 'ALL' | 'TECHNICAL' | 'FINANCIAL';
}

export class DeclareCoiDto {
  @ApiProperty({ enum: ['NO_CONFLICT', 'DECLARED_CONFLICT'] })
  @IsIn(['NO_CONFLICT', 'DECLARED_CONFLICT'])
  decision!: 'NO_CONFLICT' | 'DECLARED_CONFLICT';

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @TrimString()
  @IsString()
  @MaxLength(2000)
  conflictDetails?: string;
}

export class ScoreEntryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  criterionId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Alias for criterionId' })
  @IsOptional()
  @IsUUID('4')
  criteriaId?: string;

  @ApiProperty({ example: '88.50' })
  @TrimString()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/, {
    message: 'scoreValue must be a non-negative decimal with up to 2 decimal places.',
  })
  scoreValue!: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @TrimString()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

export class SubmitScoresDto {
  @ApiProperty()
  @IsBoolean()
  submit!: boolean;

  @ApiProperty({ type: [ScoreEntryDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScoreEntryDto)
  scores!: ScoreEntryDto[];
}
