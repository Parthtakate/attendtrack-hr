import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { LoginDto, RefreshTokenDto } from './dto/auth.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async login(dto: LoginDto, ipAddress?: string) {
    const user = await this.prisma.user.findUnique({
      where: { phone: dto.phone },
    });

    if (!user || user.deletedAt) {
      throw new UnauthorizedException({
        code: 'ACCOUNT_NOT_FOUND',
        message: 'Account not found',
      });
    }

    if (!user.isActive) {
      throw new ForbiddenException({
        code: 'ACCOUNT_INACTIVE',
        message: 'Account is inactive',
      });
    }

    const passwordValid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordValid) {
      await this.prisma.auditLog.create({
        data: {
          id: ulid(),
          userId: user.id,
          role: user.role,
          action: 'LOGIN_FAILED',
          module: 'AUTH',
          ipAddress,
        },
      });
      throw new UnauthorizedException({
        code: 'INVALID_PASSWORD',
        message: 'Invalid credentials',
      });
    }

    // Device binding restriction disabled: allow valid users to log in from any device

    const tokens = await this.issueTokens(user.id, user.phone, user.role, dto.deviceId);

    await this.prisma.auditLog.create({
      data: {
        id: ulid(),
        userId: user.id,
        role: user.role,
        action: 'LOGIN_SUCCESS',
        module: 'AUTH',
        ipAddress,
      },
    });

    return {
      ...tokens,
      user: {
        id: user.id,
        employeeCode: user.employeeCode,
        name: user.name,
        phone: user.phone,
        role: user.role,
        department: user.department,
      },
    };
  }

  async refresh(dto: RefreshTokenDto) {
    let payload: { sub: string; deviceId?: string };
    try {
      payload = this.jwtService.verify(dto.refreshToken, {
        secret: this.configService.get<string>('JWT_REFRESH_SECRET') ?? 'dev-refresh-secret',
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (payload.deviceId !== dto.deviceId) {
      throw new UnauthorizedException('Device mismatch');
    }

    const storedTokens = await this.prisma.refreshToken.findMany({
      where: {
        userId: payload.sub,
        deviceId: dto.deviceId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
    });

    let matchedTokenId: string | null = null;
    for (const t of storedTokens) {
      const isMatch = await bcrypt.compare(dto.refreshToken, t.tokenHash);
      if (isMatch) {
        matchedTokenId = t.id;
        break;
      }
    }

    if (!matchedTokenId) {
      throw new UnauthorizedException('Refresh token revoked or not found');
    }

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.deletedAt || !user.isActive) {
      throw new UnauthorizedException('User inactive');
    }

    if (user.deviceId !== dto.deviceId) {
      throw new UnauthorizedException('Device binding mismatch or reset. Please log in again.');
    }

    // Rotate: revoke old token and issue new pair
    await this.prisma.refreshToken.update({
      where: { id: matchedTokenId },
      data: { revokedAt: new Date() },
    });

    return this.issueTokens(user.id, user.phone, user.role, dto.deviceId);
  }

  async logout(userId: string, deviceId: string) {
    await this.prisma.refreshToken.updateMany({
      where: { userId, deviceId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return { loggedOut: true };
  }

  async registerFcmToken(userId: string, fcmToken: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { fcmToken },
    });
    return { registered: true };
  }

  async forgotPassword(phone: string, ipAddress?: string) {
    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (user && !user.deletedAt && user.isActive) {
      await this.prisma.auditLog.create({
        data: {
          id: ulid(),
          userId: user.id,
          role: user.role,
          action: 'PASSWORD_RESET_REQUESTED',
          module: 'AUTH',
          ipAddress,
        },
      });
    }
    return {
      message: 'If the phone number is registered, a reset request has been logged for Admin/HR verification.',
    };
  }

  async resetPassword(phone: string, newPassword: string, ipAddress?: string) {
    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user || user.deletedAt || !user.isActive) {
      throw new UnauthorizedException('Invalid or inactive account');
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash },
      });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.id,
          role: user.role,
          action: 'PASSWORD_RESET_COMPLETED',
          module: 'AUTH',
          ipAddress,
        },
      });
    });

    return { reset: true };
  }

  private async issueTokens(userId: string, phone: string, role: string, deviceId: string) {
    const accessToken = this.jwtService.sign(
      { sub: userId, phone, role, deviceId },
      {
        secret: this.configService.get<string>('JWT_ACCESS_SECRET') ?? 'dev-access-secret',
        expiresIn: this.configService.get<string>('JWT_ACCESS_EXPIRY') ?? '15m',
      },
    );

    const refreshToken = this.jwtService.sign(
      { sub: userId, deviceId },
      {
        secret: this.configService.get<string>('JWT_REFRESH_SECRET') ?? 'dev-refresh-secret',
        expiresIn: this.configService.get<string>('JWT_REFRESH_EXPIRY') ?? '7d',
      },
    );

    const tokenHash = await bcrypt.hash(refreshToken, 10);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await this.prisma.refreshToken.create({
      data: {
        id: ulid(),
        userId,
        tokenHash,
        deviceId,
        expiresAt,
      },
    });

    return { accessToken, refreshToken };
  }
}
