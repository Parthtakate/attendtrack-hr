import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsNumber,
  IsEnum,
  IsInt,
  Min,
  Max,
  IsIn,
  IsBoolean,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FieldVisitStatus } from '@prisma/client';

export class CreateFieldVisitDto {
  @ApiProperty({ example: 'Client Onboarding Visit' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({ example: 'Collect KYC and verify site' })
  @IsString()
  @IsNotEmpty()
  purpose!: string;

  @ApiProperty({ example: 'emp-1' })
  @IsString()
  @IsNotEmpty()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-20' })
  @IsString()
  @IsNotEmpty()
  visitDate!: string;

  @ApiProperty({ example: '10:30 AM' })
  @IsString()
  @IsNotEmpty()
  scheduledTime!: string;

  @ApiPropertyOptional({ example: 'Acme Logistics' })
  @IsOptional()
  @IsString()
  customerName?: string;

  @ApiPropertyOptional({ example: 'Andheri East, Mumbai' })
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional({ example: 'Near water tank' })
  @IsOptional()
  @IsString()
  landmark?: string;

  @ApiPropertyOptional({ example: 'Call site supervisor on arrival' })
  @IsOptional()
  @IsString()
  instructions?: string;

  @ApiProperty({ example: 19.1136 })
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ example: 72.8697 })
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng!: number;

  @ApiPropertyOptional({ enum: ['CURRENT_GPS', 'MAP', 'SEARCH', 'MANUAL'] })
  @IsOptional()
  @IsIn(['CURRENT_GPS', 'MAP', 'SEARCH', 'MANUAL'])
  locationSource?: string;

  @ApiPropertyOptional({ example: 12.5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  destinationAccuracy?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  locationCapturedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  locationConfirmedAt?: string;

  @ApiPropertyOptional({ example: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(10)
  @Max(10000)
  geofenceRadiusM?: number;
}

export class AssignFieldVisitDto {
  @ApiProperty({ example: 'emp-2' })
  @IsString()
  @IsNotEmpty()
  employeeId!: string;
}

export class UpdateFieldVisitStatusDto {
  @ApiProperty({ enum: FieldVisitStatus })
  @IsEnum(FieldVisitStatus)
  status!: FieldVisitStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  completionDetails?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  accuracy?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  capturedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  gpsUnavailable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  gpsFailureReason?: string;
}

export class ReviewFieldVisitExceptionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  decision!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;
}

export class FieldVisitQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional({ enum: FieldVisitStatus })
  @IsOptional()
  @IsEnum(FieldVisitStatus)
  status?: FieldVisitStatus;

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
