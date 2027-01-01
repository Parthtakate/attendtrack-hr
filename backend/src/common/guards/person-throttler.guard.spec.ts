import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerModule, ThrottlerStorage } from '@nestjs/throttler';
import { PersonThrottlerGuard, REQUEST_LIMITS } from './person-throttler.guard';
import { AuthController } from '../../modules/auth/auth.controller';
import { AuthService } from '../../modules/auth/auth.service';

describe('PersonThrottlerGuard', () => {
  const jwt = new JwtService({});
  const secrets: Record<string, string> = {
    JWT_ACCESS_SECRET: 'access',
    JWT_REFRESH_SECRET: 'refresh',
  };
  // The real one would prefer the secrets of a local .env file.
  const config = { getOrThrow: (name: string) => secrets[name] } as unknown as ConfigService;
  const guard = new PersonThrottlerGuard(
    [],
    {} as ThrottlerStorage,
    new Reflector(),
    jwt,
    config,
  );
  const office = '203.0.113.7';
  const countedAs = (headers: Record<string, string>, body?: unknown) =>
    guard['getTracker']({ ip: office, headers, body });
  const bearer = (secret: string, expiresIn = 900) => ({
    authorization: `Bearer ${jwt.sign({ sub: 'emp-1' }, { secret, expiresIn })}`,
  });

  it('should count signed-in people separately, also when their token has run out', async () => {
    expect(await countedAs(bearer('access'))).toBe('user:emp-1');
    expect(await countedAs(bearer('access', -60))).toBe('user:emp-1');
  });

  it('should count a session renewal for its owner', async () => {
    const refreshToken = jwt.sign({ sub: 'emp-1' }, { secret: 'refresh' });
    expect(await countedAs({}, { refreshToken })).toBe('user:emp-1');
  });

  it('should count by address without a genuine token', async () => {
    const byOffice = `address:${office}`;
    expect(await countedAs({})).toBe(byOffice);
    expect(await countedAs(bearer('made-up'))).toBe(byOffice);
    expect(await countedAs({ authorization: 'Bearer' })).toBe(byOffice);
    expect(await countedAs({}, { refreshToken: 'made-up' })).toBe(byOffice);
    expect(await countedAs({}, { refreshToken: { $ne: 1 } })).toBe(byOffice);
  });

  describe('signing in', () => {
    const accepted = 201;
    const refused = 429;
    let app: NestExpressApplication;

    beforeEach(async () => {
      const module = await Test.createTestingModule({
        imports: [ThrottlerModule.forRoot(REQUEST_LIMITS)],
        controllers: [AuthController],
        providers: [
          { provide: AuthService, useValue: { login: () => ({}) } },
          { provide: JwtService, useValue: jwt },
          { provide: ConfigService, useValue: config },
          { provide: APP_GUARD, useClass: PersonThrottlerGuard },
        ],
      }).compile();
      app = module.createNestApplication<NestExpressApplication>();
      app.set('trust proxy', 1);
      await app.listen(0, '127.0.0.1');
    });

    afterEach(() => app.close());

    const signIn = async (phone: string, address = office) => {
      const response = await fetch(`${await app.getUrl()}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': address },
        body: JSON.stringify({ phone }),
      });
      return response.status;
    };
    const times = (count: number, attempt: (i: number) => Promise<number>) =>
      Promise.all(Array.from({ length: count }, (_, i) => attempt(i)));
    const countOf = (statuses: number[], status: number) =>
      statuses.filter((s) => s === status).length;

    it('should let 50 people of one office in, but not a list of numbers', async () => {
      const people = await times(50, (i) => signIn(`+9198000000${10 + i}`));
      expect(countOf(people, accepted)).toBe(50);

      const more = await times(20, (i) => signIn(`+9197000000${10 + i}`));
      expect(countOf(more, accepted)).toBe(10);
    });

    it('should stop guessing without keeping the owner out', async () => {
      const spellings = ['+919876543210', '+91 98765-43210'];
      const guesses = await times(12, (i) => signIn(spellings[i % 2], '198.51.100.9'));
      expect(countOf(guesses, accepted)).toBe(5);
      expect(countOf(guesses, refused)).toBe(7);

      expect(await signIn('+919876543210')).toBe(accepted);
    });

    it('should stop guessing from many addresses', async () => {
      const guesses = await times(40, (i) => signIn('+919876543210', `198.51.100.${i}`));
      expect(countOf(guesses, accepted)).toBe(30);
    });
  });
});
