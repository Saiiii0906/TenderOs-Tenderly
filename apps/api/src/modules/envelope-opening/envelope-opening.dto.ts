import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { TrimString } from '../../common/decorators/trim.decorator';

export class OpenEnvelopeDto {
  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @TrimString()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class QualificationDecisionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  proposalId!: string;

  @ApiProperty({ enum: ['TECH_QUALIFIED', 'TECH_DISQUALIFIED'] })
  @IsIn(['TECH_QUALIFIED', 'TECH_DISQUALIFIED'])
  techStatus!: 'TECH_QUALIFIED' | 'TECH_DISQUALIFIED';

  @ApiProperty({ minLength: 5, maxLength: 2000 })
  @TrimString()
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  rationale!: string;
}

export class QualifyTechnicalDto {
  @ApiProperty({ type: [QualificationDecisionDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QualificationDecisionDto)
  decisions!: QualificationDecisionDto[];
}
