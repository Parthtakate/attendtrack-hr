import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { INDIAN_STATES, WEEKDAYS } from '../india-holiday-calendar';

const STATE_CODES = INDIAN_STATES.map((s) => s.code);
const WEEKDAY_CODES = WEEKDAYS.map((w) => w.code);
const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class UpdateHolidayConfigDto {
  @ApiProperty({ example: 'MH', enum: STATE_CODES })
  @IsString()
  @IsIn(STATE_CODES, { message: 'Unsupported Indian state code' })
  stateCode!: string;

  @ApiProperty({ example: ['SUN'], enum: WEEKDAY_CODES, isArray: true })
  @IsArray()
  @IsIn(WEEKDAY_CODES, { each: true, message: 'Invalid weekly off day' })
  weeklyOffs!: string[];

  @ApiPropertyOptional({
    description:
      'ISO date keys (YYYY-MM-DD) of default India holidays the company observes. When omitted, existing selection/defaults are preserved.',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(ISO_DATE_ONLY, { each: true, message: 'observedHolidayDates must contain YYYY-MM-DD date keys' })
  observedHolidayDates?: string[];

  @ApiPropertyOptional({
    description:
      'ISO date keys (YYYY-MM-DD) of default India holidays disabled by Admin (tentative/incorrect date correction).',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(ISO_DATE_ONLY, { each: true, message: 'disabledHolidayDates must contain YYYY-MM-DD date keys' })
  disabledHolidayDates?: string[];
}

export class CreateCompanyHolidayDto {
  @ApiProperty({ example: 'Company Founders Day' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: '2026-05-15', description: 'Date-only value (YYYY-MM-DD). Timezones are not accepted.' })
  @IsString()
  @Matches(ISO_DATE_ONLY, { message: 'date must be a YYYY-MM-DD date-only value' })
  date!: string;

  @ApiPropertyOptional({ example: 'MH', description: 'null/omitted = applies in all states' })
  @IsOptional()
  @IsIn(STATE_CODES, { message: 'Unsupported Indian state code' })
  stateCode?: string | null;
}

export class UpdateCompanyHolidayDto {
  @ApiPropertyOptional({ example: 'Company Founders Day' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({ example: '2026-05-15', description: 'Date-only value (YYYY-MM-DD). Timezones are not accepted.' })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_ONLY, { message: 'date must be a YYYY-MM-DD date-only value' })
  date?: string;

  @ApiPropertyOptional({ example: 'MH', nullable: true })
  @IsOptional()
  @IsIn(STATE_CODES, { message: 'Unsupported Indian state code' })
  stateCode?: string | null;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class MonthQueryDto {
  @ApiProperty({ example: 12 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month!: number;

  @ApiProperty({ example: 2026 })
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  year!: number;
}
