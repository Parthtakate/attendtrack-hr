import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HalfDaySession, LeaveStatus, LeaveType } from '@prisma/client';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = { message: 'Dates must look like 2026-12-31' };
const REASON_MESSAGE = { message: 'A reason is required' };
const toBoolean = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

export class LeavePeriodDto {
  @ApiProperty({ example: '2026-12-20' })
  @Matches(DATE_ONLY, DATE_MESSAGE)
  startDate!: string;

  @ApiProperty({ example: '2026-12-21' })
  @Matches(DATE_ONLY, DATE_MESSAGE)
  endDate!: string;
}

export class CreateLeaveDto extends LeavePeriodDto {
  @ApiProperty({ enum: LeaveType })
  @IsEnum(LeaveType)
  type!: LeaveType;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isHalfDay = false;

  @ApiPropertyOptional({ enum: HalfDaySession, description: 'Required for a half day' })
  @ValidateIf((dto: CreateLeaveDto) => dto.isHalfDay || dto.halfDaySession !== undefined)
  @IsEnum(HalfDaySession, { message: 'Choose the first or the second half of the day' })
  halfDaySession?: HalfDaySession;

  @ApiProperty({ example: 'Family function' })
  @IsString()
  @Matches(/\S/, REASON_MESSAGE)
  @MaxLength(500)
  reason!: string;
}

export class LeavePreviewDto extends LeavePeriodDto {
  @ApiProperty({ enum: LeaveType })
  @IsEnum(LeaveType)
  type!: LeaveType;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isHalfDay = false;
}

export class ApproveLeaveDto {
  @ApiPropertyOptional({ example: 'Approved by HR' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reviewNote?: string;
}

/** Rejecting a request, or keeping leave that the employee asked to cancel. */
export class RefuseLeaveDto {
  @ApiProperty({ example: 'Too many people are away that week' })
  @IsString()
  @Matches(/\S/, REASON_MESSAGE)
  @MaxLength(500)
  reviewNote!: string;
}

export class CancelLeaveDto {
  @ApiPropertyOptional({ description: 'Required once the leave is approved' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ShortenLeaveDto extends LeavePeriodDto {
  @ApiProperty({ example: 'Came back early' })
  @IsString()
  @Matches(/\S/, REASON_MESSAGE)
  @MaxLength(500)
  reason!: string;
}

export const PAID_LEAVE_TYPES = [LeaveType.CASUAL, LeaveType.SICK, LeaveType.EARNED] as const;

export class LeaveAllowanceDto {
  @ApiProperty({ enum: PAID_LEAVE_TYPES })
  @IsIn(PAID_LEAVE_TYPES, { message: 'Unpaid leave has no allowance' })
  leaveType!: LeaveType;

  @ApiProperty({ example: 12, description: 'Days per year; half days are possible' })
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  @Max(366)
  totalAllowed!: number;

  @ApiProperty({ example: 2027 })
  @IsInt()
  @Min(2020)
  @Max(2100)
  year!: number;
}

export class LeaveBalanceQueryDto {
  @ApiPropertyOptional({ example: 2027 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional({ description: 'Name or employee code' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class LeaveQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional({ enum: LeaveStatus })
  @IsOptional()
  @IsEnum(LeaveStatus)
  status?: LeaveStatus;

  @ApiPropertyOptional({ description: 'Only approved leave that the employee wants to cancel' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  cancelRequested?: boolean;

  @ApiPropertyOptional({ example: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;

  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  year?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
