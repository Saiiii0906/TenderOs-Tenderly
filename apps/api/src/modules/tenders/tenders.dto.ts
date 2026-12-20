import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AwardMethod, EnvelopeMode } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { TrimString } from '../../common/decorators/trim.decorator';

export class RequirementInputDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({ example: 'ELIG-01' })
  @TrimString()
  @IsString()
  @MinLength(2)
  @MaxLength(32)
  code!: string;

  @ApiProperty({ enum: ['LEGAL', 'FINANCIAL', 'EXPERIENCE', 'CERTIFICATION', 'COMMERCIAL'] })
  @IsIn(['LEGAL', 'FINANCIAL', 'EXPERIENCE', 'CERTIFICATION', 'COMMERCIAL'])
  category!: 'LEGAL' | 'FINANCIAL' | 'EXPERIENCE' | 'CERTIFICATION' | 'COMMERCIAL';

  @ApiProperty()
  @TrimString()
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  title!: string;

  @ApiProperty()
  @IsBoolean()
  mandatory!: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  thresholdText?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  requiredEvidence?: string;

  @ApiProperty({ enum: ['HUMAN_CONFIRMED', 'DRAFT_AI', 'DISMISSED'] })
  @IsIn(['HUMAN_CONFIRMED', 'DRAFT_AI', 'DISMISSED'])
  confirmationStatus!: 'HUMAN_CONFIRMED' | 'DRAFT_AI' | 'DISMISSED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sourceAiJobId?: string;
}

export class CriterionInputDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({ example: 'TECH-01' })
  @TrimString()
  @IsString()
  @MinLength(2)
  @MaxLength(32)
  code!: string;

  @ApiProperty({ enum: ['TECHNICAL', 'FINANCIAL'] })
  @IsIn(['TECHNICAL', 'FINANCIAL'])
  category!: 'TECHNICAL' | 'FINANCIAL';

  @ApiProperty()
  @TrimString()
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  title!: string;

  @ApiProperty({ example: '60' })
  @IsString()
  @Matches(/^\d+(\.\d{1,4})?$/, { message: 'weight must be a positive decimal string.' })
  weight!: string;

  @ApiProperty({ example: '100' })
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/, { message: 'maxScore must be a positive decimal string.' })
  maxScore!: string;
}

export class CreateTenderDraftDto {
  @ApiProperty()
  @TrimString()
  @IsString()
  @MinLength(3)
  @MaxLength(240)
  title!: string;

  @ApiProperty()
  @TrimString()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  category!: string;

  @ApiProperty({ enum: EnvelopeMode })
  @IsEnum(EnvelopeMode)
  envelopeMode!: EnvelopeMode;

  @ApiProperty({ enum: AwardMethod })
  @IsEnum(AwardMethod)
  awardMethod!: AwardMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/, {
    message: 'estimatedValue must be a valid non-negative decimal string.',
  })
  estimatedValue?: string;

  @ApiProperty({ example: 'USD' })
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @ApiProperty()
  @TrimString()
  @IsString()
  @MinLength(5)
  @MaxLength(8000)
  scopeSummary!: string;

  @ApiProperty()
  @IsDateString()
  clarificationDeadlineUtc!: string;

  @ApiProperty()
  @IsDateString()
  submissionDeadlineUtc!: string;

  @ApiProperty()
  @IsDateString()
  openingScheduledUtc!: string;

  @ApiPropertyOptional({ example: '70' })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  technicalWeight?: string;

  @ApiPropertyOptional({ example: '30' })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  financialWeight?: string;

  @ApiProperty({ type: [RequirementInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RequirementInputDto)
  requirements!: RequirementInputDto[];

  @ApiProperty({ type: [CriterionInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CriterionInputDto)
  criteria!: CriterionInputDto[];

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  documentIds!: string[];
}

export class UpdateTenderDraftDto {
  @ApiPropertyOptional()
  @IsOptional()
  @TrimString()
  @IsString()
  @MinLength(3)
  @MaxLength(240)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @TrimString()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  category?: string;

  @ApiPropertyOptional({ enum: EnvelopeMode })
  @IsOptional()
  @IsEnum(EnvelopeMode)
  envelopeMode?: EnvelopeMode;

  @ApiPropertyOptional({ enum: AwardMethod })
  @IsOptional()
  @IsEnum(AwardMethod)
  awardMethod?: AwardMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  estimatedValue?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @TrimString()
  @IsString()
  @MinLength(5)
  @MaxLength(8000)
  scopeSummary?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  clarificationDeadlineUtc?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  submissionDeadlineUtc?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  openingScheduledUtc?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  technicalWeight?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  financialWeight?: string;

  @ApiPropertyOptional({ type: [RequirementInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RequirementInputDto)
  requirements?: RequirementInputDto[];

  @ApiPropertyOptional({ type: [CriterionInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CriterionInputDto)
  criteria?: CriterionInputDto[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  documentIds?: string[];
}

export class AmendTenderDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiProperty({ enum: ['SUBSTANTIVE', 'DEADLINE_ONLY'] })
  @IsIn(['SUBSTANTIVE', 'DEADLINE_ONLY'])
  amendmentType!: 'SUBSTANTIVE' | 'DEADLINE_ONLY';

  @ApiProperty()
  @TrimString()
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  summary!: string;

  @ApiProperty()
  @TrimString()
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @TrimString()
  @IsString()
  @MinLength(10)
  @MaxLength(8000)
  scopeSummary?: string;

  @ApiProperty()
  @IsDateString()
  submissionDeadlineUtc!: string;

  @ApiProperty()
  @IsDateString()
  openingScheduledUtc!: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  documentIds?: string[];
}

export class CancelTenderDto {
  @ApiProperty()
  @TrimString()
  @IsString()
  @MinLength(20)
  @MaxLength(2000)
  reason!: string;
}
