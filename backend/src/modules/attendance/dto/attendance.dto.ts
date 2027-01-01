import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  NotEquals,
  Max,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AttendanceStatus } from '@prisma/client';
import { LEAVE_DEVICE_ID } from '../../../common/shift';

export class CheckInDto {
  @ApiProperty({ example: 19.076 })
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ example: 72.8777 })
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng!: number;

  @ApiProperty({ example: 15.5, description: 'GPS accuracy in metres (max 100)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  accuracy!: number;

  @ApiProperty({ example: 'android-device-uuid-001' })
  @IsString()
  @IsNotEmpty()
  // Would make the check-in look like leave.
  @NotEquals(LEAVE_DEVICE_ID)
  deviceId!: string;
}

export class CheckOutDto {
  @ApiProperty({ example: 19.076 })
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ example: 72.8777 })
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng!: number;

  @ApiProperty({ example: 18.0, description: 'GPS accuracy in metres (max 100)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  accuracy!: number;
}

export class ManualAttendanceUpdateDto {
  @ApiPropertyOptional({ example: '2026-12-19T12:30:00.000Z' })
  @IsOptional()
  @IsDateString()
  @Matches(/T\d{2}:\d{2}.*(Z|[+-]\d{2}:\d{2})$/, {
    message: 'checkOutAt needs a time and a time zone',
  })
  checkOutAt?: string;

  @ApiPropertyOptional({ enum: AttendanceStatus })
  @IsOptional()
  @IsEnum(AttendanceStatus)
  status?: AttendanceStatus;

  @ApiProperty({ example: 'Forgot to check out' })
  @IsString()
  @Matches(/\S/, { message: 'A reason is required' })
  reason!: string;
}

export class AttendanceQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional({ example: '2026-12-19' })
  @IsOptional()
  @IsString()
  date?: string;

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

  @ApiPropertyOptional({ description: 'Only past shifts that were never checked out' })
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  missedCheckOut?: boolean;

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
