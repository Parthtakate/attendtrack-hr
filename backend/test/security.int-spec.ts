import { JwtService } from '@nestjs/jwt';
import { AttendanceStatus, Role, SalaryType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { spawnSync } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import { ulid } from 'ulid';
import { createFirstAdmin } from '../src/create-first-admin';
import { Person, Reply, startTestServer, TestServer } from './test-server';

const HOUR_MS = 3600000;

describe('security', () => {
  let server: TestServer;
  let admin: Person;
  let hr: Person;

  beforeAll(async () => {
    server = await startTestServer();
  });
  beforeEach(async () => {
    await server.emptyDatabase();
    admin = await server.person(Role.ADMIN);
    hr = await server.person(Role.HR);
  });
  afterAll(() => server?.stop());

  async function send(who: Person, method: string, path: string, extra = {}): Promise<Reply> {
    const form = new FormData();
    for (const [key, value] of Object.entries({ lat: 19, lng: 72, accuracy: 10, ...extra })) {
      form.set(key, String(value));
    }
    form.set('selfie', new Blob([Buffer.from('image')], { type: 'image/webp' }), 'selfie.webp');
    const response = await fetch(server.baseUrl + path, {
      method,
      headers: { Authorization: `Bearer ${who.token}` },
      body: form,
    });
    const json = (await response.json()) as { data?: unknown; error?: Reply['error'] };
    return { status: response.status, data: json.data, error: json.error };
  }
  const checkIn = (who: Person, deviceId = 'phone-1') =>
    send(who, 'POST', '/attendance/check-in', { deviceId });
  const checkOut = (who: Person, id: string) =>
    send(who, 'PATCH', `/attendance/${id}/check-out`);
  const recordOf = (id: string) =>
    server.prisma.attendance.findUniqueOrThrow({ where: { id } });
  const setStatus = (id: string, status: AttendanceStatus) =>
    server.call(hr, 'PATCH', `/attendance/${id}/manual-update`, { status, reason: 'Test' });

  /** A check-in of today, six hours ago. */
  async function checkedIn(who: Person): Promise<string> {
    const { status, data } = await checkIn(who);
    expect(status).toBe(201);
    await server.prisma.attendance.update({
      where: { id: data.id },
      data: { checkInAt: new Date(Date.now() - 6 * HOUR_MS) },
    });
    return data.id;
  }

  describe('check-out', () => {
    it('still works for an open shift', async () => {
      const who = await server.person();
      const id = await checkedIn(who);
      expect(await checkOut(who, id)).toMatchObject({ status: 200, data: { status: 'PRESENT' } });
      expect((await checkOut(who, id)).status).toBe(409);
    });

    it.each(['ABSENT', 'HALF_DAY'] as const)('cannot change what HR set to %s', async (status) => {
      const who = await server.person();
      const id = await checkedIn(who);
      await setStatus(id, status);
      expect(await checkOut(who, id)).toMatchObject({
        status: 409,
        error: { code: 'CHECK_OUT_NOT_ALLOWED' },
      });
      expect(await recordOf(id)).toMatchObject({ status, checkOutAt: null });
      const ping = { attendanceId: id, lat: 19, lng: 72, accuracy: 10, clientAt: new Date() };
      const answer = await server.call(who, 'POST', '/location/ping', ping);
      expect(answer.error).toMatchObject({ code: 'SHIFT_OVER' });
    });

    it('cannot end leave that was approved over an absent check-in', async () => {
      const who = await server.person();
      const id = await checkedIn(who);
      await setStatus(id, 'ABSENT');
      const { date } = await recordOf(id);
      const today = date.toISOString().slice(0, 10);
      const leave = await server.call(
        who,
        'POST',
        '/leaves',
        { type: 'UNPAID', startDate: today, endDate: today, reason: 'Test' },
        { 'x-idempotency-key': ulid() },
      );
      await server.call(hr, 'PATCH', `/leaves/${leave.data.id}/approve`, {});
      expect((await recordOf(id)).status).toBe('LEAVE');
      expect((await checkOut(who, id)).status).toBe(409);
      expect(await recordOf(id)).toMatchObject({ status: 'LEAVE', checkOutAt: null });
    });

    it('counts once when it is sent twice at the same moment, and keeps the selfie', async () => {
      const who = await server.person();
      const id = await checkedIn(who);
      const answers = await Promise.all([checkOut(who, id), checkOut(who, id)]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
      const count = await server.prisma.auditLog.count({
        where: { targetId: id, action: 'CHECK_OUT' },
      });
      expect(count).toBe(1);
      const selfie = (await recordOf(id)).checkOutSelfie as string;
      expect(existsSync(join(process.cwd(), '.local-storage', selfie))).toBe(true);
    });
  });

  it('refuses a check-in that looks like leave', async () => {
    const who = await server.person();
    expect((await checkIn(who, 'SYSTEM')).status).toBe(400);
    expect(await server.prisma.attendance.count()).toBe(0);
  });

  it('pays nothing for a day HR set to absent, also after a check-out attempt', async () => {
    const who = await server.person();
    await server.prisma.salaryConfig.create({
      data: {
        id: ulid(),
        employeeId: who.id,
        salaryType: SalaryType.DAILY_WAGE,
        dailyRate: 800,
        effectiveFrom: new Date('2026-01-01'),
        createdBy: admin.id,
      },
    });
    const id = await checkedIn(who);
    await setStatus(id, 'ABSENT');
    await checkOut(who, id);
    const { date } = await recordOf(id);
    const month = { month: date.getUTCMonth() + 1, year: date.getUTCFullYear() };
    const payroll = await server.call(hr, 'POST', '/payroll/generate', month, {
      'x-idempotency-key': ulid(),
    });
    expect(payroll.status).toBe(201);
    const snapshot = await server.prisma.payrollSnapshot.findFirstOrThrow({
      where: { employeeId: who.id },
    });
    expect(Number(snapshot.netPayable)).toBe(0);
  });

  it('refuses admin tokens signed with the secret of earlier versions', async () => {
    const forged = new JwtService({}).sign(
      { sub: admin.id, role: Role.ADMIN },
      { secret: 'dev-access-secret' },
    );
    const answer = await server.call({ ...admin, token: forged }, 'GET', '/employees');
    expect(answer.status).toBe(401);
  });

  it('lets only an admin change roles, and nobody their own', async () => {
    const who = await server.person();
    const supervisor = await server.person(Role.SUPERVISOR);
    for (const person of [who, supervisor, hr, admin]) {
      const own = await server.call(person, 'PATCH', `/employees/${person.id}/role`, {
        role: Role.ADMIN,
      });
      expect(own.status).toBe(403);
    }
    const byAdmin = await server.call(admin, 'PATCH', `/employees/${who.id}/role`, {
      role: Role.HR,
    });
    expect(byAdmin).toMatchObject({ status: 200, data: { role: 'HR' } });
  });

  describe('first admin', () => {
    const input = {
      FIRST_ADMIN_NAME: 'First Admin',
      FIRST_ADMIN_PHONE: '+919000000001',
      FIRST_ADMIN_PASSWORD: 'a-long-test-password',
    };
    const admins = () => server.prisma.user.findMany({ where: { role: Role.ADMIN } });
    beforeEach(() => server.emptyDatabase());

    it('is created once, can sign in, and is in the audit log', async () => {
      await createFirstAdmin(server.prisma, input);
      const [created] = await admins();
      expect(await bcrypt.compare(input.FIRST_ADMIN_PASSWORD, created.passwordHash)).toBe(true);
      const login = await fetch(`${server.baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: input.FIRST_ADMIN_PHONE,
          password: input.FIRST_ADMIN_PASSWORD,
          deviceId: 'phone-1',
        }),
      });
      expect(login.status).toBe(201);
      const log = await server.prisma.auditLog.count({ where: { action: 'FIRST_ADMIN_CREATED' } });
      expect(log).toBe(1);

      const second = { ...input, FIRST_ADMIN_PHONE: '+919000000002' };
      await expect(createFirstAdmin(server.prisma, second)).rejects.toThrow('already an admin');
      await server.prisma.user.updateMany({ data: { isActive: false } });
      await expect(createFirstAdmin(server.prisma, second)).rejects.toThrow('already an admin');
      expect(await admins()).toHaveLength(1);
    });

    it('is created only once by two runs at the same moment', async () => {
      const second = { ...input, FIRST_ADMIN_PHONE: '+919000000002' };
      const runs = await Promise.allSettled([
        createFirstAdmin(server.prisma, input),
        createFirstAdmin(server.prisma, second),
      ]);
      expect(runs.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await admins()).toHaveLength(1);
    });

    it.each([
      ['FIRST_ADMIN_NAME', ' '],
      ['FIRST_ADMIN_PHONE', '9000000001'],
      ['FIRST_ADMIN_PASSWORD', 'too-short'],
    ])('needs a usable %s', async (name, value) => {
      const attempt = createFirstAdmin(server.prisma, { ...input, [name]: value });
      await expect(attempt).rejects.toThrow(name);
      expect(await admins()).toHaveLength(0);
    });
  });

  it.each([
    ['production', 'postgresql://u:p@localhost:1/x'],
    ['development', 'postgresql://u:p@db.example.com:1/x'],
  ])('refuses the dev seed with NODE_ENV=%s and %s', (NODE_ENV, DATABASE_URL) => {
    const backend = join(__dirname, '..');
    const run = spawnSync(
      process.execPath,
      [join(backend, 'node_modules/ts-node/dist/bin.js'), '-T', 'prisma/seed.dev.ts'],
      { cwd: backend, env: { ...process.env, NODE_ENV, DATABASE_URL }, encoding: 'utf8' },
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('The dev seed only runs with NODE_ENV=development');
  });
});
