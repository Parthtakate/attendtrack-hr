import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEnum,
  IsBoolean,
  IsNumber,
  Matches,
  Max,
  MaxLength,
  MinLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Role, SalaryType } from '@prisma/client';
import { ENGLISH_NAME } from '../../../common/english-name';
import { NEW_PASSWORD_MIN_LENGTH, PASSWORD_TOO_SHORT } from '../../../common/password-rules';

const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** The name for payroll in English letters. Null or empty text removes it. */
class EnglishNameDto {
  @ApiPropertyOptional({ example: 'Rahul Sharma', nullable: true })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/g, ' ') || null : value,
  )
  @IsString()
  @MaxLength(100, { message: 'The English name is too long' })
  @Matches(ENGLISH_NAME, { message: 'Write the English name in English letters' })
  englishName?: string | null;
}

export class CreateEmployeeDto extends EnglishNameDto {
  @ApiPropertyOptional({ example: 'EMP-101' })
  @IsOptional()
  @IsString()
  employeeCode?: string;

  @ApiProperty({ example: 'Amit Sharma' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'Enter the name' })
  name!: string;

  @ApiProperty({ example: '+919876543299' })
  @IsString()
  @Matches(/^\+[1-9]\d{7,14}$/, {
    message: 'Enter the phone with the country code, like +919876543210',
  })
  phone!: string;

  @ApiProperty({ example: 'Temp@1234xyz' })
  @IsString()
  @MinLength(NEW_PASSWORD_MIN_LENGTH, { message: PASSWORD_TOO_SHORT })
  password!: string;

  @ApiPropertyOptional({ description: 'Field staff: may check in outside the office geofence' })
  @IsOptional()
  @IsBoolean()
  geofenceExempt?: boolean;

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

export class UpdateEmployeeDto extends EnglishNameDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'Enter the name' })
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

  @ApiPropertyOptional({ description: 'Field staff: may check in outside the office geofence' })
  @IsOptional()
  @IsBoolean()
  geofenceExempt?: boolean;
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

const isFor = (type: SalaryType) => (dto: CreateSalaryConfigDto) => dto.salaryType === type;

export class CreateSalaryConfigDto {
  @ApiProperty({ enum: SalaryType })
  @IsEnum(SalaryType)
  salaryType!: SalaryType;

  @ApiPropertyOptional({ example: 26000 })
  @ValidateIf(isFor(SalaryType.MONTHLY_FIXED))
  @Type(() => Number)
  @IsNumber({}, { message: 'Enter the monthly salary' })
  @Min(0.01, { message: 'The salary must be more than 0' })
  @Max(99_999_999, { message: 'The salary is too large' })
  monthlySalary?: number;

  @ApiPropertyOptional({ example: 800 })
  @ValidateIf(isFor(SalaryType.DAILY_WAGE))
  @Type(() => Number)
  @IsNumber({}, { message: 'Enter the daily rate' })
  @Min(0.01, { message: 'The salary must be more than 0' })
  @Max(99_999_999, { message: 'The salary is too large' })
  dailyRate?: number;

  @ApiProperty({ example: '2026-12-01' })
  @IsString()
  @Matches(ISO_DATE_ONLY, { message: 'The start date must be a YYYY-MM-DD date' })
  effectiveFrom!: string;

  @ApiPropertyOptional({
    description: 'Corrects the entry with the same start date. The old one is kept as history.',
  })
  @IsOptional()
  @IsBoolean()
  replaceExisting?: boolean;
}
