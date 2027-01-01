import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AttendanceStatus, Prisma, Role } from '@prisma/client';
import { mkdtempSync, rmSync } from 'fs';
import { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { PrismaService } from '../src/prisma/prisma.service';

export interface Person {
  id: string;
  role: Role;
  token: string;
}
export interface Reply {
  status: number;
  data: any;
  error?: { code: string; message: string };
}

export const day = (key: string) => new Date(`${key}T00:00:00.000Z`);

export type TestServer = Awaited<ReturnType<typeof startTestServer>>;

/** The whole server with an empty test database, and what the tests need to use it. */
export async function startTestServer() {
  const projectFolder = process.cwd();
  const filesFolder = mkdtempSync(join(tmpdir(), 'attendtrack-test-'));
  // Selfies and payslips of the tests must not mix with those of the local server.
  process.chdir(filesFolder);
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app: INestApplication = module.createNestApplication({ logger: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalInterceptors(new ResponseInterceptor());
  app.useGlobalFilters(new HttpExceptionFilter());
  await app.listen(0);
  const baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;
  const prisma = app.get(PrismaService);
  const jwt = app.get(JwtService, { strict: false });
  let phone = 9000000000;

  async function emptyDatabase() {
    const tables = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT tablename AS name FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(
      `TRUNCATE ${tables.map((t) => `"${t.name}"`).join(', ')} CASCADE`,
    );
  }
  await emptyDatabase();

  async function person(role: Role = Role.EMPLOYEE, data: object = {}): Promise<Person> {
    const user = await prisma.user.create({
      data: {
        id: ulid(),
        name: `Test ${role} ${++phone}`,
        phone: `+91${phone}`,
        passwordHash: 'not-used',
        role,
        ...data,
      },
    });
    const token = jwt.sign(
      { sub: user.id, phone: user.phone, role, deviceId: 'dev-1' },
      { secret: app.get(ConfigService).get<string>('JWT_ACCESS_SECRET') },
    );
    return { id: user.id, role, token };
  }

  async function call(
    who: Person,
    method: string,
    path: string,
    body?: object,
    headers: Record<string, string> = {},
  ): Promise<Reply> {
    const response = await fetch(baseUrl + path, {
      method,
      headers: {
        Authorization: `Bearer ${who.token}`,
        'Content-Type': 'application/json',
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = (await response.json()) as { data?: unknown; error?: Reply['error'] };
    return { status: response.status, data: json.data, error: json.error };
  }

  const attended = (who: Person, date: string, data: object = {}) =>
    prisma.attendance.create({
      data: {
        id: ulid(),
        employeeId: who.id,
        date: day(date),
        checkInAt: new Date(`${date}T03:30:00.000Z`),
        checkOutAt: new Date(`${date}T12:30:00.000Z`),
        checkInLat: new Prisma.Decimal(19),
        checkInLng: new Prisma.Decimal(72),
        checkInSelfie: 'selfie',
        deviceId: 'dev-1',
        status: AttendanceStatus.PRESENT,
        ...data,
      },
    });

  /** Attendance on every working day of November 2026 that has no record yet. */
  async function attendedNovember(who: Person, without: string[] = []) {
    // Cancelling a leave leaves hidden records behind; a check-in would use them again.
    await prisma.attendance.deleteMany({
      where: { employeeId: who.id, deletedAt: { not: null } },
    });
    const existing = await prisma.attendance.findMany({ where: { employeeId: who.id } });
    const taken = [...without, ...existing.map((a) => a.date.toISOString().slice(0, 10))];
    for (const date of NOVEMBER_WORKING_DAYS) {
      if (!taken.includes(date)) await attended(who, date);
    }
  }

  async function stop() {
    await app.close();
    process.chdir(projectFolder);
    rmSync(filesFolder, { recursive: true, force: true });
  }

  return {
    app, prisma, baseUrl, emptyDatabase, person, call, attended, attendedNovember, stop,
  };
}

/** Without Sundays (1, 8, 15, 22, 29) and the holiday on the 24th: 24 days. */
export const NOVEMBER_WORKING_DAYS = Array.from(
  { length: 30 },
  (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`,
).filter((d) => !['01', '08', '15', '22', '24', '29'].includes(d.slice(8)));
