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
      const made = await server.call(hr, 'POST', '/field-visits', {
        title: 'Visit',
        purpose: 'Check',
        employeeId: who.id,
        visitDate: today(),
        scheduledTime: '10:00',
        lat: 19,
        lng: 72,
      });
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

  it('B8: Present Today has as many people as its list', async () => {
    await server.attended(employee, today(), { status: AttendanceStatus.HALF_DAY });
    await server.attended(await server.person(), today());
    const number = await server.call(hr, 'GET', '/reports/daily');
    const list = await server.call(hr, 'GET', '/reports/daily/details?category=presentToday');
    expect(number.data.presentToday).toBe(2);
    expect(list.data.items).toHaveLength(2);
  });
});
