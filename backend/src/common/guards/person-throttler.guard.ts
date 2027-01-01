import { ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  normalizeIp,
  ThrottlerGuard,
  ThrottlerModuleOptions,
  ThrottlerOptions,
  ThrottlerStorage,
} from '@nestjs/throttler';
import { Request } from 'express';

type LimitedRequest = Pick<Request, 'ip' | 'headers' | 'body'>;

export function byAddress(req: Partial<LimitedRequest>): string {
  return `address:${normalizeIp(req.ip ?? 'unknown')}`;
}

function phoneDigits(req: Partial<LimitedRequest>): string {
  const phone: unknown = req.body?.phone;
  return typeof phone === 'string' ? phone.replace(/\D/g, '') : '';
}

/**
 * For signing in, where the person is not known yet. The address counts too, so that
 * wrong passwords sent from elsewhere do not keep the owner of the number out.
 */
export function byPhoneAndAddress(req: Partial<LimitedRequest>): string {
  return `phone:${phoneDigits(req)} ${byAddress(req)}`;
}

const MINUTE_MS = 60000;

/** Requests a minute, for each route separately. */
export const REQUEST_LIMITS: ThrottlerOptions[] = [
  { name: 'default', ttl: MINUTE_MS, limit: 60 },
  {
    // Stops floods; high enough for a whole office behind one address.
    name: 'address',
    ttl: MINUTE_MS,
    limit: 600,
    getTracker: byAddress,
  },
  {
    // Stops guessing one person's password from many addresses.
    name: 'phone',
    ttl: MINUTE_MS,
    limit: 30,
    getTracker: (req) => `phone:${phoneDigits(req)}`,
    skipIf: (context: ExecutionContext) =>
      !phoneDigits(context.switchToHttp().getRequest<LimitedRequest>()),
  },
];

/** A whole office can sign in within a minute; one person can try 5 passwords. */
export const SIGN_IN_LIMITS = {
  default: { ttl: MINUTE_MS, limit: 5, getTracker: byPhoneAndAddress },
  address: { ttl: MINUTE_MS, limit: 60 },
};

/**
 * Counts requests per signed-in person instead of per internet address, because
 * everybody in one office shares the same address.
 */
@Injectable()
export class PersonThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {
    super(options, storageService, reflector);
  }

  protected async getTracker(req: LimitedRequest): Promise<string> {
    const [scheme, accessToken] = (req.headers.authorization ?? '').split(' ');
    const userId =
      (scheme.toLowerCase() === 'bearer' &&
        this.userIdFrom(accessToken, 'JWT_ACCESS_SECRET')) ||
      this.userIdFrom(req.body?.refreshToken, 'JWT_REFRESH_SECRET');
    return userId ? `user:${userId}` : byAddress(req);
  }

  /** An expired token still tells whose request it is; a made-up one does not. */
  private userIdFrom(token: unknown, secretName: string): string | undefined {
    if (typeof token !== 'string' || !token) return undefined;
    try {
      return this.jwtService.verify<{ sub?: string }>(token, {
        secret: this.configService.getOrThrow<string>(secretName),
        ignoreExpiration: true,
      }).sub;
    } catch {
      return undefined;
    }
  }
}
