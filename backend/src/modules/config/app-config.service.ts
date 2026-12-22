import { BadRequestException, Injectable } from '@nestjs/common';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  UpdateAppConfigDto,
  UpdateCompanyProfileDto,
} from './dto/app-config.dto';

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

@Injectable()
export class AppConfigService {
  private static readonly CONFIG_ID = 'default';
  private salaryPolicy = {
    version: 1,
    basicPct: 50,
    hraPct: 20,
    allowancesPct: 30,
    effectiveFrom: new Date().toISOString(),
  };

  constructor(private readonly prisma: PrismaService) {}

  async getSalaryPolicy() {
    const latest = await this.prisma.auditLog.findFirst({
      where: { module: 'CONFIG', action: 'SALARY_POLICY_UPDATED' },
      orderBy: { createdAt: 'desc' },
    });
    const meta = latest?.meta as Record<string, any> | null;
    if (meta && typeof meta.basicPct === 'number') {
      return {
        version: Number(meta.version ?? 1),
        basicPct: Number(meta.basicPct),
        hraPct: Number(meta.hraPct),
        allowancesPct: Number(meta.allowancesPct),
        effectiveFrom: String(meta.effectiveFrom ?? latest!.createdAt.toISOString()),
      };
    }
    return this.salaryPolicy;
  }

  async updateSalaryPolicy(
    user: AuthUser,
    body: { basicPct: number; hraPct: number; allowancesPct: number },
    ipAddress?: string,
  ) {
    const { basicPct, hraPct, allowancesPct } = body;
    if (
      basicPct < 0 ||
      hraPct < 0 ||
      allowancesPct < 0 ||
      Math.abs(basicPct + hraPct + allowancesPct - 100) > 0.001
    ) {
      throw new BadRequestException(
        'Basic, HRA, and Allowances percentages must be non-negative and total 100%',
      );
    }

    const previous = await this.getSalaryPolicy();
    const nextPolicy = {
      version: previous.version + 1,
      basicPct,
      hraPct,
      allowancesPct,
      effectiveFrom: new Date().toISOString(),
    };

    await this.prisma.auditLog.create({
      data: {
        id: ulid(),
        userId: user.userId,
        role: user.role,
        action: 'SALARY_POLICY_UPDATED',
        module: 'CONFIG',
        meta: {
          ...nextPolicy,
          oldValues: previous,
          newValues: nextPolicy,
        } as any,
        ipAddress,
      },
    });

    this.salaryPolicy = nextPolicy;
    return nextPolicy;
  }

  async getAppVersion(currentVersion?: string) {
    const config = await this.prisma.appConfig.findUnique({
      where: { id: AppConfigService.CONFIG_ID },
    });

    const minAndroidVersion = config?.minAndroidVersion ?? '1.0.0';
    const forceUpdateMessage =
      config?.forceUpdateMessage ?? 'A mandatory update is required to continue.';

    const updateRequired = currentVersion
      ? compareSemver(currentVersion, minAndroidVersion) < 0
      : false;

    return {
      minAndroidVersion,
      forceUpdateMessage,
      updateRequired,
      updateUrl: process.env.APP_UPDATE_URL ?? null,
    };
  }

  async updateAppVersion(
    user: AuthUser,
    dto: UpdateAppConfigDto,
    ipAddress?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.appConfig.upsert({
        where: { id: AppConfigService.CONFIG_ID },
        update: {
          minAndroidVersion: dto.minAndroidVersion,
          forceUpdateMessage: dto.forceUpdateMessage,
        },
        create: {
          id: AppConfigService.CONFIG_ID,
          minAndroidVersion: dto.minAndroidVersion,
          minIosVersion: '1.0.0',
          forceUpdateMessage: dto.forceUpdateMessage,
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'APP_CONFIG_UPDATED',
          module: 'CONFIG',
          targetId: updated.id,
          meta: {
            minAndroidVersion: dto.minAndroidVersion,
            forceUpdateMessage: dto.forceUpdateMessage,
          },
          ipAddress,
        },
      });

      return {
        minAndroidVersion: updated.minAndroidVersion,
        forceUpdateMessage: updated.forceUpdateMessage,
      };
    });
  }

  async getOffices(activeOnly = false) {
    return this.prisma.officeLocation.findMany({
      where: activeOnly ? { isActive: true } : undefined,
      orderBy: { createdAt: 'desc' },
    });
  }

  async createOffice(
    user: AuthUser,
    dto: { name: string; address: string; lat: number; lng: number; radiusMeters?: number },
    ipAddress?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const office = await tx.officeLocation.create({
        data: {
          id: ulid(),
          name: dto.name,
          address: dto.address,
          lat: dto.lat,
          lng: dto.lng,
          radiusMeters: dto.radiusMeters ?? 100,
          isActive: true,
        },
      });
      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'OFFICE_LOCATION_CREATED',
          module: 'CONFIG',
          targetId: office.id,
          meta: { name: office.name, radiusMeters: office.radiusMeters },
          ipAddress,
        },
      });
      return office;
    });
  }

  async updateOffice(
    user: AuthUser,
    id: string,
    dto: { name?: string; address?: string; lat?: number; lng?: number; radiusMeters?: number; isActive?: boolean },
    ipAddress?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const office = await tx.officeLocation.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.address !== undefined ? { address: dto.address } : {}),
          ...(dto.lat !== undefined ? { lat: dto.lat } : {}),
          ...(dto.lng !== undefined ? { lng: dto.lng } : {}),
          ...(dto.radiusMeters !== undefined ? { radiusMeters: dto.radiusMeters } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'OFFICE_LOCATION_UPDATED',
          module: 'CONFIG',
          targetId: office.id,
          meta: { name: office.name, isActive: office.isActive, radiusMeters: office.radiusMeters },
          ipAddress,
        },
      });
      return office;
    });
  }

  async getOfficeHistory() {
    return this.prisma.auditLog.findMany({
      where: {
        module: 'CONFIG',
        action: { in: ['OFFICE_LOCATION_CREATED', 'OFFICE_LOCATION_UPDATED'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async getCompanyProfile() {
    const latest = await this.prisma.auditLog.findFirst({
      where: { module: 'CONFIG', action: 'COMPANY_PROFILE_UPDATED' },
      orderBy: { createdAt: 'desc' },
    });
    const meta = latest?.meta as Record<string, any> | null;
    if (meta && typeof meta.companyName === 'string') {
      return {
        companyName: meta.companyName,
        legalName: meta.legalName ?? null,
        address: meta.address ?? null,
        contactEmail: meta.contactEmail ?? null,
        contactPhone: meta.contactPhone ?? null,
        timezone: meta.timezone ?? 'Asia/Kolkata',
        updatedAt: latest!.createdAt.toISOString(),
      };
    }
    return {
      companyName: 'AttendTrack HR',
      legalName: null,
      address: null,
      contactEmail: null,
      contactPhone: null,
      timezone: 'Asia/Kolkata',
      updatedAt: null,
    };
  }

  async updateCompanyProfile(
    user: AuthUser,
    dto: UpdateCompanyProfileDto,
    ipAddress?: string,
  ) {
    const profile = {
      companyName: dto.companyName.trim(),
      legalName: dto.legalName?.trim() || null,
      address: dto.address?.trim() || null,
      contactEmail: dto.contactEmail?.trim() || null,
      contactPhone: dto.contactPhone?.trim() || null,
      timezone: dto.timezone?.trim() || 'Asia/Kolkata',
    };

    const log = await this.prisma.auditLog.create({
      data: {
        id: ulid(),
        userId: user.userId,
        role: user.role,
        action: 'COMPANY_PROFILE_UPDATED',
        module: 'CONFIG',
        meta: profile as any,
        ipAddress,
      },
    });

    return {
      ...profile,
      updatedAt: log.createdAt.toISOString(),
    };
  }
}
