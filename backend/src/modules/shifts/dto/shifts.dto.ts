import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsInt,
  IsBoolean,
  IsArray,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateShiftDto {
  @ApiProperty({ example: 'GEN-09' })
  @IsString()
  @IsNotEmpty()
  code!: string;

  @ApiProperty({ example: 'General Day Shift' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: '09:00' })
  @IsString()
  @IsNotEmpty()
  startTime!: string;

  @ApiProperty({ example: '18:00' })
  @IsString()
  @IsNotEmpty()
  endTime!: string;

  @ApiPropertyOptional({ default: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  breakMinutes = 60;

  @ApiPropertyOptional({ default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  graceMinutes = 10;

  @ApiPropertyOptional({ default: 300 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  halfDayThresholdMin = 300;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  overtimeEligible = false;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isNightShift = false;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  workingDays?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  weeklyOffs?: string[];
}

export class AssignShiftDto {
  @ApiProperty({ example: 'emp-1' })
  @IsString()
  @IsNotEmpty()
  employeeId!: string;

  @ApiProperty({ example: 'shift-1' })
  @IsString()
  @IsNotEmpty()
  shiftId!: string;

  @ApiProperty({ example: '2026-12-21' })
  @IsString()
  @IsNotEmpty()
  effectiveFrom!: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsString()
  effectiveTo?: string;
}
