import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { LoginDto, RefreshTokenDto } from './dto/auth.dto';
import { AuthUser } from '../../common/decorators/current-user.decorator';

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
        geofenceExempt: user.geofenceExempt,
        consentVersion: user.consentVersion,
        consentAcceptedAt: user.consentAcceptedAt,
      },
    };
  }

  /** A signed-in person changes their own password; their other phones are signed out. */
  async changePassword(
    userId: string,
    deviceId: string,
    currentPassword: string,
    newPassword: string,
    ipAddress?: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt || !user.isActive) {
      throw new UnauthorizedException('Invalid or inactive account');
    }
    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) {
      throw new BadRequestException({
        code: 'CURRENT_PASSWORD_WRONG',
        message: 'The current password is wrong',
      });
    }
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null, deviceId: { not: deviceId } },
        data: { revokedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId,
          role: user.role,
          action: 'PASSWORD_CHANGED',
          module: 'AUTH',
          ipAddress,
        },
      });
    });
    return { changed: true };
  }

  /** Records that this person accepted the privacy notice shown in the app. */
  async recordConsent(userId: string, version: string) {
    const consentAcceptedAt = new Date();
    await this.prisma.user.update({
      where: { id: userId },
      data: { consentVersion: version, consentAcceptedAt },
    });
    return { consentVersion: version, consentAcceptedAt };
  }

  async refresh(dto: RefreshTokenDto) {
    let payload: { sub: string; deviceId?: string };
    try {
      payload = this.jwtService.verify(dto.refreshToken, {
        secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (payload.deviceId !== dto.deviceId) {
      throw new UnauthorizedException('Device mismatch');
    }

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.deletedAt || !user.isActive) {
      throw new UnauthorizedException('User inactive');
    }

    // Login no longer binds users to one device, so user.deviceId is not checked here.
    // The session itself stays tied to its device by the token check above and the lookup below.

    // Rotate: use up the old token in a single update, so it works once even if sent twice at the same time
    const { count } = await this.prisma.refreshToken.updateMany({
      where: {
        userId: user.id,
        deviceId: dto.deviceId,
        tokenHash: this.hashRefreshToken(dto.refreshToken),
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { revokedAt: new Date() },
    });
    if (count !== 1) {
      throw new UnauthorizedException('Refresh token revoked or not found');
    }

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

  async resetPassword(
    admin: AuthUser,
    phone: string,
    newPassword: string,
    ipAddress?: string,
  ) {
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
      // The log names the admin who did it, and whose password was reset.
      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: admin.userId,
          role: admin.role,
          action: 'PASSWORD_RESET_COMPLETED',
          module: 'AUTH',
          targetId: user.id,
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
        secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: this.configService.get<string>('JWT_ACCESS_EXPIRY') ?? '15m',
      },
    );

    const refreshToken = this.jwtService.sign(
      { sub: userId, deviceId, jti: ulid() },
      {
        secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: this.configService.get<string>('JWT_REFRESH_EXPIRY') ?? '7d',
      },
    );

    const tokenHash = this.hashRefreshToken(refreshToken);
    // The row expires when the token does, whatever JWT_REFRESH_EXPIRY says.
    const decoded = this.jwtService.decode?.(refreshToken) as { exp?: number } | null;
    const expiresAt = decoded?.exp
      ? new Date(decoded.exp * 1000)
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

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

  // Not bcrypt: it only reads the first 72 bytes, which are the same in all of a user's tokens.
  private hashRefreshToken(refreshToken: string): string {
    return createHash('sha256').update(refreshToken).digest('hex');
  }
}
