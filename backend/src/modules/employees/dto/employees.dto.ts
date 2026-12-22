import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEnum,
  IsBoolean,
  IsNumber,
  Matches,
  MinLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Role, SalaryType } from '@prisma/client';

const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class CreateEmployeeDto {
  @ApiPropertyOptional({ example: 'EMP-101' })
  @IsOptional()
  @IsString()
  employeeCode?: string;

  @ApiProperty({ example: 'Amit Sharma' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: '+919876543299' })
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @ApiProperty({ example: 'Temp@1234' })
  @IsString()
  @MinLength(6)
  password!: string;

  @ApiProperty({ enum: Role })
  @IsEnum(Role)
  role!: Role;

  @ApiPropertyOptional({ example: 'Field Sales' })
  @IsOptional()
  @IsString()
  department?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  supervisorId?: string;

  @ApiPropertyOptional({
    example: '2026-01-15',
    description: 'Date-only employment start date (YYYY-MM-DD).',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_ONLY, { message: 'dateOfJoining must be a YYYY-MM-DD date-only value' })
  dateOfJoining?: string | null;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Date-only employment end date (YYYY-MM-DD). Null/omitted means currently employed.',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_ONLY, { message: 'exitDate must be a YYYY-MM-DD date-only value' })
  exitDate?: string | null;
}

export class UpdateEmployeeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  department?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    example: '2026-01-15',
    description: 'Date-only employment start date (YYYY-MM-DD). Send null to clear.',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_ONLY, { message: 'dateOfJoining must be a YYYY-MM-DD date-only value' })
  dateOfJoining?: string | null;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Date-only employment end date (YYYY-MM-DD). Send null to clear.',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_ONLY, { message: 'exitDate must be a YYYY-MM-DD date-only value' })
  exitDate?: string | null;
}

export class AssignRoleDto {
  @ApiProperty({ enum: Role })
  @IsEnum(Role)
  role!: Role;
}

export class AssignSupervisorDto {
  @ApiProperty({ example: 'sup-1' })
  @IsString()
  @IsNotEmpty()
  supervisorId!: string;
}

export class CreateSalaryConfigDto {
  @ApiProperty({ enum: SalaryType })
  @IsEnum(SalaryType)
  salaryType!: SalaryType;

  @ApiPropertyOptional({ example: 26000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  monthlySalary?: number;

  @ApiPropertyOptional({ example: 800 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  dailyRate?: number;

  @ApiProperty({ example: '2026-12-01' })
  @IsString()
  @IsNotEmpty()
  effectiveFrom!: string;
}
