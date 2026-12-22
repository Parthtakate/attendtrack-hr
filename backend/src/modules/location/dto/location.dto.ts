import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsInt,
  IsISO8601,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LocationPingDto {
  @ApiProperty({ example: '01JF...' })
  @IsString()
  @IsNotEmpty()
  attendanceId!: string;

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

  @ApiProperty({ example: 25.0, description: 'GPS accuracy in metres (max 100)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  accuracy!: number;

  @ApiPropertyOptional({ example: 85 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  batteryLevel?: number;

  @ApiProperty({ example: '2026-12-19T13:10:00.000Z' })
  @IsISO8601()
  clientAt!: string;
}

export class TimelineQueryDto {
  @ApiProperty({ example: '01JF...' })
  @IsString()
  @IsNotEmpty()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-19' })
  @IsString()
  @IsNotEmpty()
  date!: string;
}
