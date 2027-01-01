import { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ulid } from 'ulid';
import { Person, Reply, startTestServer, TestServer } from './test-server';
import { RetentionService } from '../src/modules/retention/retention.service';

const DAY_MS = 24 * 3600000;

/** The changes made for the first launch: passwords, consent, field staff, retention, health. */
describe('launch', () => {
  let server: TestServer;
  let admin: Person;
  let hr: Person;
  let phone = 9100000000;

  beforeAll(async () => {
    server = await startTestServer();
  });
  beforeEach(async () => {
    await server.emptyDatabase();
    admin = await server.person(Role.ADMIN);
    hr = await server.person(Role.HR);
  });
  afterAll(() => server?.stop());

  async function open(method: string, path: string, body: object): Promise<Reply> {
    const response = await fetch(server.baseUrl + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await response.json()) as { data?: unknown; error?: Reply['error'] };
    return { status: response.status, data: json.data, error: json.error };
  }

  /** A person who can really sign in. */
  async function withPassword(password: string, data: object = {}) {
    const who = await server.person(Role.EMPLOYEE, {
      phone: `+91${++phone}`,
      passwordHash: await bcrypt.hash(password, 4),
      ...data,
    });
    const user = await server.prisma.user.findUniqueOrThrow({ where: { id: who.id } });
    return { ...who, phone: user.phone };
  }
  const login = (p: string, password: string, deviceId: string) =>
    open('POST', '/auth/login', { phone: p, password, deviceId });
  const asToken = (who: Person, token: string): Person => ({ ...who, token });

  async function checkIn(who: Person, lat: number, lng: number): Promise<Reply> {
    const form = new FormData();
    for (const [key, value] of Object.entries({ lat, lng, accuracy: 10, deviceId: 'phone-1' })) {
      form.set(key, String(value));
    }
    form.set('selfie', new Blob([Buffer.from('image')], { type: 'image/webp' }), 'selfie.webp');
    const response = await fetch(server.baseUrl + '/attendance/check-in', {
      method: 'POST',
      headers: { Authorization: `Bearer ${who.token}` },
      body: form,
    });
    const json = (await response.json()) as { data?: unknown; error?: Reply['error'] };
    return { status: response.status, data: json.data, error: json.error };
  }

  describe('change password', () => {
    it('needs the current password and ten characters, then signs the other phones out', async () => {
      const who = await withPassword('OldPassword1');
      const a = await login(who.phone, 'OldPassword1', 'phone-A');
      const b = await login(who.phone, 'OldPassword1', 'phone-B');
      expect(a.status).toBe(201);
      const me = asToken(who, a.data.accessToken);

      const wrong = await server.call(me, 'POST', '/auth/change-password', {
        currentPassword: 'NotMyPassword',
        newPassword: 'BrandNewPass1',
      });
      expect(wrong).toMatchObject({ status: 400, error: { code: 'CURRENT_PASSWORD_WRONG' } });
      const short = await server.call(me, 'POST', '/auth/change-password', {
        currentPassword: 'OldPassword1',
        newPassword: 'Short1',
      });
      expect(short.status).toBe(400);

      const ok = await server.call(me, 'POST', '/auth/change-password', {
        currentPassword: 'OldPassword1',
        newPassword: 'BrandNewPass1',
      });
      expect(ok).toMatchObject({ status: 201, data: { changed: true } });

      // Phone B is signed out; phone A keeps working; the new password signs in.
      const refreshB = await open('POST', '/auth/refresh', {
        refreshToken: b.data.refreshToken,
        deviceId: 'phone-B',
      });
      expect(refreshB.status).toBe(401);
      const refreshA = await open('POST', '/auth/refresh', {
        refreshToken: a.data.refreshToken,
        deviceId: 'phone-A',
      });
      expect(refreshA.status).toBe(201);
      expect((await login(who.phone, 'BrandNewPass1', 'phone-C')).status).toBe(201);
      expect((await login(who.phone, 'OldPassword1', 'phone-C')).status).toBe(401);
    });
  });

  describe('admin resets a password', () => {
    it('needs ten characters and logs the admin as the actor', async () => {
      const who = await withPassword('OldPassword1');
      const short = await server.call(admin, 'POST', '/auth/reset-password', {
        phone: who.phone,
        newPassword: 'Short1',
      });
      expect(short.status).toBe(400);
      const ok = await server.call(admin, 'POST', '/auth/reset-password', {
        phone: who.phone,
        newPassword: 'ResetByAdmin1',
      });
      expect(ok.status).toBe(201);
      expect((await login(who.phone, 'ResetByAdmin1', 'phone-A')).status).toBe(201);
      const log = await server.prisma.auditLog.findFirstOrThrow({
        where: { action: 'PASSWORD_RESET_COMPLETED' },
      });
      expect(log).toMatchObject({ userId: admin.id, role: Role.ADMIN, targetId: who.id });
      // HR may not reset passwords.
      const byHr = await server.call(hr, 'POST', '/auth/reset-password', {
        phone: who.phone,
        newPassword: 'ResetByHr123',
      });
      expect(byHr.status).toBe(403);
    });

    it('new accounts need ten characters too', async () => {
      const short = await server.call(admin, 'POST', '/employees', {
        name: 'New Person',
        phone: '+919199999999',
        password: 'Short1',
        role: Role.EMPLOYEE,
      });
      expect(short.status).toBe(400);
    });
  });

  describe('privacy notice', () => {
    it('is recorded per person and returned at sign-in', async () => {
      const who = await withPassword('OldPassword1');
      const first = await login(who.phone, 'OldPassword1', 'phone-A');
      expect(first.data.user).toMatchObject({ consentVersion: null, consentAcceptedAt: null });

      const me = asToken(who, first.data.accessToken);
      const accepted = await server.call(me, 'POST', '/auth/consent', { version: '2027-01' });
      expect(accepted.status).toBe(201);
      expect(accepted.data.consentVersion).toBe('2027-01');

      const second = await login(who.phone, 'OldPassword1', 'phone-A');
      expect(second.data.user.consentVersion).toBe('2027-01');
      expect(second.data.user.consentAcceptedAt).toBeTruthy();
      expect(second.data.user.geofenceExempt).toBe(false);
    });
  });

  describe('deactivation', () => {
    it('refuses the admin who tries to deactivate themselves', async () => {
      const self = await server.call(admin, 'PATCH', `/employees/${admin.id}`, { isActive: false });
      expect(self).toMatchObject({ status: 400, error: { code: 'SELF_DEACTIVATE' } });
      const other = await server.person();
      const ok = await server.call(admin, 'PATCH', `/employees/${other.id}`, { isActive: false });
      expect(ok.status).toBe(200);
      expect(ok.data.isActive).toBe(false);
    });
  });

  describe('field staff', () => {
    it('can be set by HR, is listed, and lets the person check in away from the office', async () => {
      await server.prisma.officeLocation.create({
        data: { id: ulid(), name: 'Office', address: 'Main road', lat: 19, lng: 72, radiusMeters: 100 },
      });
      const office = await server.person();
      const field = await server.person();

      const set = await server.call(hr, 'PATCH', `/employees/${field.id}`, { geofenceExempt: true });
      expect(set.status).toBe(200);
      expect(set.data.geofenceExempt).toBe(true);
      const listed = await server.call(hr, 'GET', `/employees?limit=500`);
      expect(listed.status).toBe(200);
      expect(listed.data.meta.limit).toBe(100);
      expect(listed.data.items.find((e: any) => e.id === field.id).geofenceExempt).toBe(true);

      // About a kilometre from the office.
      const far = await checkIn(office, 19.01, 72);
      expect(far.status).toBe(400);
      expect(far.error?.message).toContain('Outside office geofence');
      const fine = await checkIn(field, 19.01, 72);
      expect(fine.status).toBe(201);
      const record = await server.prisma.attendance.findFirstOrThrow({ where: { employeeId: field.id } });
      expect(record.geofenceStatus).toBeNull();
    });
  });

  describe('retention', () => {
    it('deletes old location points, selfies and keys, and nothing recent or about leave', async () => {
      const who = await server.person();
      const old = new Date(Date.now() - 200 * DAY_MS);
      const oldDay = old.toISOString().slice(0, 10);
      const recentDay = new Date(Date.now() - 2 * DAY_MS).toISOString().slice(0, 10);
      const oldAttendance = await server.attended(who, oldDay, { checkOutSelfie: 'old-out' });
      const recentAttendance = await server.attended(who, recentDay);
      const leaveDay = new Date(Date.now() - 300 * DAY_MS).toISOString().slice(0, 10);
      const leaveRow = await server.attended(who, leaveDay, {
        deviceId: 'SYSTEM',
        checkInSelfie: 'LEAVE',
        status: 'LEAVE' as any,
      });
      const ping = (attendanceId: string, serverAt: Date) =>
        server.prisma.locationPing.create({
          data: {
            id: ulid(),
            employeeId: who.id,
            attendanceId,
            lat: 19,
            lng: 72,
            accuracy: 5,
            clientAt: serverAt,
            serverAt,
          },
        });
      await ping(oldAttendance.id, old);
      await ping(recentAttendance.id, new Date());
      await server.prisma.idempotencyKey.create({
        data: { key: 'old-key', endpoint: '/x', statusCode: 201, response: {}, createdAt: old },
      });
      await server.prisma.idempotencyKey.create({
        data: { key: 'new-key', endpoint: '/x', statusCode: 201, response: {} },
      });
      await server.prisma.refreshToken.create({
        data: {
          id: ulid(),
          userId: who.id,
          tokenHash: 'h1',
          deviceId: 'd',
          expiresAt: new Date(Date.now() - 40 * DAY_MS),
        },
      });
      await server.prisma.refreshToken.create({
        data: { id: ulid(), userId: who.id, tokenHash: 'h2', deviceId: 'd', expiresAt: new Date(Date.now() + DAY_MS) },
      });

      const result = await server.app.get(RetentionService).deleteOldData();
      expect(result).toEqual({ locationPings: 1, idempotencyKeys: 1, refreshTokens: 1, selfies: 2 });

      const cleared = await server.prisma.attendance.findUniqueOrThrow({ where: { id: oldAttendance.id } });
      expect(cleared).toMatchObject({ checkInSelfie: '', checkOutSelfie: null, status: 'PRESENT' });
      const kept = await server.prisma.attendance.findUniqueOrThrow({ where: { id: recentAttendance.id } });
      expect(kept.checkInSelfie).toBe('selfie');
      const leave = await server.prisma.attendance.findUniqueOrThrow({ where: { id: leaveRow.id } });
      expect(leave.checkInSelfie).toBe('LEAVE');
      expect(await server.prisma.idempotencyKey.findUnique({ where: { key: 'new-key' } })).not.toBeNull();
      expect(await server.prisma.refreshToken.count()).toBe(1);
      // A second run finds nothing more.
      expect(await server.app.get(RetentionService).deleteOldData()).toEqual({
        locationPings: 0,
        idempotencyKeys: 0,
        refreshTokens: 0,
        selfies: 0,
      });
    });
  });

  describe('health', () => {
    it('reports the database, migrations and where files go', async () => {
      const response = await fetch(server.baseUrl + '/health');
      const json = (await response.json()) as { data: any };
      expect(response.status).toBe(200);
      expect(json.data.database).toBe('ok');
      expect(json.data.migrations).toBeGreaterThanOrEqual(6);
      expect(json.data.storage).toBe('local');
    });
  });
});
