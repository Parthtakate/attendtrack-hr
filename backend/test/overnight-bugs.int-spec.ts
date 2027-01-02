import { AttendanceStatus, Role } from '@prisma/client';
import { LocationAlertService } from '../src/modules/location/location-alert.service';
import { Person, startTestServer, TestServer } from './test-server';

const HOUR_MS = 3600000;

/** The bugs B3 to B8 that the overnight test of 2027-01-02 found. */
describe('overnight bugs', () => {
  let server: TestServer;
  let admin: Person;
  let hr: Person;
  let supervisor: Person;
  let employee: Person;

  beforeAll(async () => {
    server = await startTestServer();
  });
  beforeEach(async () => {
    await server.emptyDatabase();
    admin = await server.person(Role.ADMIN);
    hr = await server.person(Role.HR);
    supervisor = await server.person(Role.SUPERVISOR);
    employee = await server.person(Role.EMPLOYEE);
  });
  afterAll(() => server?.stop());

  const assign = (who: string, supervisorId: string) =>
    server.call(admin, 'POST', `/employees/${who}/supervisor`, { supervisorId });
  const team = (supervisorId: string) =>
    server.prisma.supervisorTeam.count({ where: { supervisorId, removedAt: null } });
  /** The date in India. */
  const today = () => new Date(Date.now() + 5.5 * HOUR_MS).toISOString().slice(0, 10);

  const makeVisit = (by: Person, forWhom: Person, body: object = {}) =>
    server.call(by, 'POST', '/field-visits', {
      title: 'Visit',
      purpose: 'Check',
      employeeId: forWhom.id,
      visitDate: today(),
      scheduledTime: '10:00',
      lat: 19,
      lng: 72,
      ...body,
    });

  /** Checked in two hours ago, and no location since. */
  const openShift = (who: Person) =>
    server.attended(who, today(), {
      checkInAt: new Date(Date.now() - 2 * HOUR_MS),
      checkOutAt: null,
    });
  const alertOf = async (id: string) =>
    (await server.prisma.attendance.findUniqueOrThrow({ where: { id } })).locationAlertAt;

  it('B3: no location alert for a day that HR closed as half day', async () => {
    const closed = await openShift(employee);
    const going = await openShift(supervisor);
    const edit = await server.call(hr, 'PATCH', `/attendance/${closed.id}/manual-update`, {
      status: AttendanceStatus.HALF_DAY,
      reason: 'Went home',
    });
    expect(edit.status).toBe(200);
    await server.app.get(LocationAlertService).checkMissingLocations();
    expect(await alertOf(closed.id)).toBeNull();
    expect(await alertOf(going.id)).not.toBeNull();

    // An alert that is already there goes away too.
    await server.call(hr, 'PATCH', `/attendance/${going.id}/manual-update`, {
      status: AttendanceStatus.HALF_DAY,
      reason: 'Went home',
    });
    expect(await alertOf(going.id)).toBeNull();
  });

  it('B4: a salary policy needs all three percentages', async () => {
    const save = (body: object) => server.call(admin, 'PATCH', '/config/salary-policy', body);
    expect((await save({ basicPct: 50, hraPct: 50 })).status).toBe(400);
    expect((await save({ basicPct: 50, hraPct: 20, allowancesPct: null })).status).toBe(400);
    expect((await save({ basicPct: 50, hraPct: 20, allowancesPct: 20 })).status).toBe(400);
    expect(await save({ basicPct: 50, hraPct: 20, allowancesPct: 30 })).toMatchObject({
      status: 200,
      data: { allowancesPct: 30 },
    });
  });

  it('B5: only an active supervisor, HR user or admin can be a supervisor', async () => {
    const other = await server.person(Role.EMPLOYEE);
    const inactive = await server.person(Role.SUPERVISOR, { isActive: false });
    expect((await assign(employee.id, supervisor.id)).status).toBe(201);

    expect((await assign(employee.id, other.id)).status).toBe(400);
    expect((await assign(supervisor.id, supervisor.id)).status).toBe(400);
    expect((await assign(employee.id, 'nobody')).status).toBe(404);
    expect((await assign(employee.id, inactive.id)).status).toBe(404);
    expect((await assign('nobody', supervisor.id)).status).toBe(404);
    // A refused change leaves the old supervisor in place.
    expect(await team(supervisor.id)).toBe(1);

    expect((await assign(employee.id, hr.id)).status).toBe(201);
    expect(await team(supervisor.id)).toBe(0);

    const create = (supervisorId: string, phone: string) =>
      server.call(admin, 'POST', '/employees', {
        name: 'New Person',
        phone,
        password: 'LongEnough12',
        role: Role.EMPLOYEE,
        supervisorId,
      });
    expect((await create(other.id, '+919199999991')).status).toBe(400);
    expect(await server.prisma.user.count({ where: { phone: '+919199999991' } })).toBe(0);
    expect((await create(supervisor.id, '+919199999992')).status).toBe(201);
  });

  it('B6: a supervisor who becomes an employee loses the team', async () => {
    await assign(employee.id, supervisor.id);
    const role = (to: Role) =>
      server.call(admin, 'PATCH', `/employees/${supervisor.id}/role`, { role: to });
    await role(Role.HR);
    expect(await team(supervisor.id)).toBe(1);
    await role(Role.EMPLOYEE);
    expect(await team(supervisor.id)).toBe(0);
  });

  it('B7: a supervisor sees their own timeline and visits, but not those of strangers', async () => {
    await assign(employee.id, supervisor.id);
    const stranger = await server.person(Role.EMPLOYEE);
    const visits: Record<string, string> = {};
    for (const who of [supervisor, employee, stranger]) {
      const made = await makeVisit(hr, who);
      expect(made.status).toBe(201);
      visits[who.id] = made.data.id;
    }
    const status = async (path: string) => (await server.call(supervisor, 'GET', path)).status;
    for (const [who, expected] of [
      [supervisor, 200],
      [employee, 200],
      [stranger, 403],
    ] as const) {
      expect(await status(`/location/timeline?employeeId=${who.id}&date=${today()}`)).toBe(expected);
      expect(await status(`/field-visits?employeeId=${who.id}`)).toBe(expected);
      expect(await status(`/field-visits/${visits[who.id]}`)).toBe(expected);
    }
    const all = await server.call(supervisor, 'GET', '/field-visits');
    expect(all.data.items.map((v: { employeeId: string }) => v.employeeId).sort()).toEqual(
      [supervisor.id, employee.id].sort(),
    );
  });

  it('B10: wrong input gets a clear message, not a server error', async () => {
    expect((await server.call(hr, 'GET', '/attendance?date=abc')).status).toBe(400);
    expect(
      (await server.call(hr, 'GET', `/location/timeline?employeeId=${employee.id}&date=abc`))
        .status,
    ).toBe(400);
    expect(
      (await server.call(hr, 'GET', '/reports/daily/details?category=presentToday&date=abc'))
        .status,
    ).toBe(400);
    expect((await makeVisit(hr, employee, { visitDate: 'abc' })).status).toBe(400);
    expect((await makeVisit(hr, employee, { visitDate: '2027-02-31' })).status).toBe(400);
    expect(
      (await server.call(admin, 'GET', '/employees/audit-logs/list?page=abc&limit=0')).status,
    ).toBe(200);
    const salary = await server.call(admin, 'POST', `/employees/${employee.id}/salary`, {
      salaryType: 'MONTHLY_FIXED',
      monthlySalary: 1e15,
      effectiveFrom: '2026-12-01',
    });
    expect(salary.status).toBe(400);
  });

  it('B10: two taps on Add Employee save one person', async () => {
    const make = () =>
      server.call(admin, 'POST', '/employees', {
        name: 'Twin Test',
        phone: '+919177777777',
        password: 'LongEnough12',
        role: Role.EMPLOYEE,
      });
    const [a, b] = await Promise.all([make(), make()]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await server.prisma.user.count({ where: { phone: '+919177777777' } })).toBe(1);
  });

  it('B11/B12: ping keys survive repeats and are not shared between people', async () => {
    const mine = await openShift(employee);
    const theirs = await openShift(supervisor);
    const ping = (who: Person, attendanceId: string, key: string, at?: string) =>
      server.call(
        who,
        'POST',
        '/location/ping',
        {
          attendanceId,
          lat: 19.2,
          lng: 72.9,
          accuracy: 5,
          clientAt: at ?? new Date().toISOString(),
        },
        { 'x-idempotency-key': key },
      );
    // The same ping twice at the same moment: no server error.
    const [a, b] = await Promise.all([
      ping(employee, mine.id, 'k1'),
      ping(employee, mine.id, 'k1'),
    ]);
    expect(a.status).toBeLessThan(300);
    expect(b.status).toBeLessThan(300);
    // Another person sending the same key gets their own answer, not the stored one.
    const c = await ping(supervisor, theirs.id, 'k1');
    expect(c.status).toBe(201);
    expect(c.data.id).toBeDefined();
    expect([a.data?.id, b.data?.id]).not.toContain(c.data.id);
    // A phone clock set to the future is refused.
    expect((await ping(employee, mine.id, 'k9', '2031-01-01T00:00:00.000Z')).status).toBe(400);
  });

  it('B13: wrong values are refused', async () => {
    const shift = (body: object) =>
      server.call(admin, 'POST', '/shifts', {
        code: 'T1',
        name: 'Test',
        startTime: '09:00',
        endTime: '18:00',
        ...body,
      });
    expect((await shift({ startTime: '99:99' })).status).toBe(400);
    expect((await shift({ endTime: 'late' })).status).toBe(400);
    const made = await shift({});
    expect(made.status).toBe(201);
    expect(
      (await server.call(admin, 'PATCH', `/shifts/${made.data.id}`, { startTime: 'late' }))
        .status,
    ).toBe(400);
    expect(
      (await server.call(admin, 'PATCH', `/shifts/${made.data.id}`, { startTime: '10:00' }))
        .status,
    ).toBe(200);

    const person = (body: object) =>
      server.call(admin, 'POST', '/employees', {
        name: 'Someone New',
        phone: '+919166666666',
        password: 'LongEnough12',
        role: Role.EMPLOYEE,
        ...body,
      });
    expect((await person({ phone: 'abc' })).status).toBe(400);
    expect((await person({ name: '   ' })).status).toBe(400);

    expect(
      (await server.call(hr, 'POST', '/payroll/generate', { month: 6, year: 2030 })).status,
    ).toBe(400);
  });

  it('B14/B15: completed visits stay done; supervisors can finish their own', async () => {
    const done = { status: 'COMPLETED', gpsUnavailable: true, gpsFailureReason: 'test' };
    const v1 = await makeVisit(hr, employee);
    expect(
      (await server.call(hr, 'PATCH', `/field-visits/${v1.data.id}/assign`, {
        employeeId: 'nobody',
      })).status,
    ).toBe(404);
    expect(
      (await server.call(employee, 'PATCH', `/field-visits/${v1.data.id}/status`, done)).status,
    ).toBe(200);
    expect(
      (await server.call(hr, 'PATCH', `/field-visits/${v1.data.id}/assign`, {
        employeeId: supervisor.id,
      })).status,
    ).toBe(400);

    const v2 = await makeVisit(hr, supervisor);
    expect(
      (await server.call(supervisor, 'PATCH', `/field-visits/${v2.data.id}/status`, done))
        .status,
    ).toBe(200);
    const v3 = await makeVisit(hr, employee);
    expect(
      (await server.call(supervisor, 'PATCH', `/field-visits/${v3.data.id}/status`, {
        status: 'IN_PROGRESS',
      })).status,
    ).toBe(403);
  });

  it('B15: unknown ids are "not found"', async () => {
    expect((await server.call(hr, 'GET', '/leaves/balances/nobody')).status).toBe(404);
    expect(
      (await server.call(hr, 'PATCH', '/holidays/company/nobody', { name: 'X' })).status,
    ).toBe(404);
  });

  it('B8: Present Today has as many people as its list', async () => {
    await server.attended(employee, today(), { status: AttendanceStatus.HALF_DAY });
    await server.attended(await server.person(), today());
    const number = await server.call(hr, 'GET', '/reports/daily');
    const list = await server.call(hr, 'GET', '/reports/daily/details?category=presentToday');
    expect(number.data.presentToday).toBe(2);
    expect(list.data.items).toHaveLength(2);
  });
});
