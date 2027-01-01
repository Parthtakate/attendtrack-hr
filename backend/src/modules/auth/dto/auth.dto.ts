import { IsString, IsNotEmpty, MinLength, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { NEW_PASSWORD_MIN_LENGTH, PASSWORD_TOO_SHORT } from '../../../common/password-rules';

export class LoginDto {
  @ApiProperty({ example: '+919876543210' })
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @ApiProperty({ example: 'Secret@123' })
  @IsString()
  @MinLength(6)
  password!: string;

  @ApiProperty({ example: 'android-device-uuid-001' })
  @IsString()
  @IsNotEmpty()
  deviceId!: string;
}

export class RefreshTokenDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  refreshToken!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  deviceId!: string;
}

export class LogoutDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  deviceId!: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: '+919876543210' })
  @IsString()
  @IsNotEmpty()
  phone!: string;
}

export class ResetPasswordDto {
  @ApiProperty({ example: '+919876543210' })
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @ApiProperty({ example: 'NewSecret@123' })
  @IsString()
  @MinLength(NEW_PASSWORD_MIN_LENGTH, { message: PASSWORD_TOO_SHORT })
  newPassword!: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;

  @ApiProperty({ example: 'NewSecret@123' })
  @IsString()
  @MinLength(NEW_PASSWORD_MIN_LENGTH, { message: PASSWORD_TOO_SHORT })
  newPassword!: string;
}

export class ConsentDto {
  @ApiProperty({ example: '2027-01', description: 'Version of the privacy notice that was accepted' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  version!: string;
}
