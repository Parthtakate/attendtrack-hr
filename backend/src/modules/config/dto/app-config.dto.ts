import {
  IsString,
  IsNotEmpty,
  IsOptional,
  Matches,
  IsNumber,
  IsBoolean,
  IsEmail,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateAppConfigDto {
  @ApiProperty({ example: '1.2.0' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d+\.\d+\.\d+$/, { message: 'minAndroidVersion must be semver (e.g. 1.2.0)' })
  minAndroidVersion!: string;

  @ApiPropertyOptional({ example: 'Please update AttendTrack HR to continue.' })
  @IsOptional()
  @IsString()
  forceUpdateMessage?: string;
}

/** All three are needed: a payroll cannot be calculated without one of them. */
export class UpdateSalaryPolicyDto {
  @ApiProperty({ example: 50 })
  @IsNumber()
  @Min(0)
  basicPct!: number;

  @ApiProperty({ example: 20 })
  @IsNumber()
  @Min(0)
  hraPct!: number;

  @ApiProperty({ example: 30 })
  @IsNumber()
  @Min(0)
  allowancesPct!: number;
}

export class CreateOfficeDto {
  @ApiProperty({ example: 'Head Office' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: 'MG Road, Bengaluru' })
  @IsString()
  @IsNotEmpty()
  address!: string;

  @ApiProperty({ example: 12.9716 })
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ example: 77.5946 })
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng!: number;

  @ApiPropertyOptional({ example: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(10)
  radiusMeters?: number;
}

export class UpdateOfficeDto {
  @ApiPropertyOptional({ example: 'Head Office' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({ example: 'MG Road, Bengaluru' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  address?: string;

  @ApiPropertyOptional({ example: 12.9716 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @ApiPropertyOptional({ example: 77.5946 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;

  @ApiPropertyOptional({ example: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(10)
  radiusMeters?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCompanyProfileDto {
  @ApiProperty({ example: 'AttendTrack Technologies' })
  @IsString()
  @IsNotEmpty()
  companyName!: string;

  @ApiPropertyOptional({ example: 'AttendTrack Technologies Pvt. Ltd.' })
  @IsOptional()
  @IsString()
  legalName?: string;

  @ApiPropertyOptional({ example: '123 MG Road, Bengaluru' })
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional({ example: 'hr@attendtrack.in' })
  @IsOptional()
  @IsEmail()
  contactEmail?: string;

  @ApiPropertyOptional({ example: '+919876543210' })
  @IsOptional()
  @IsString()
  contactPhone?: string;

  @ApiPropertyOptional({ example: 'Asia/Kolkata' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  timezone?: string;
}
