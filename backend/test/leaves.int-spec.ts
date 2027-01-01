import { INestApplication } from '@nestjs/common';
import { AttendanceStatus, LeaveType, PayrollBatchStatus, Prisma, Role } from '@prisma/client';
import { ulid } from 'ulid';
import { HolidaysService } from '../src/modules/holidays/holidays.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { day, Person, startTestServer, TestServer } from './test-server';

const YEAR = 2027;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/** January 2027: the 3rd, 10th, 17th, 24th and 31st are Sundays, the 26th is a holiday. */
describe('Leave management (integration)', () => {
  let server: TestServer;
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  let hr: Person;
  let otherHr: Person;
  let admin: Person;

  beforeAll(async () => {
    server = await startTestServer();
    ({ app, prisma, baseUrl } = server);
    [hr, otherHr, admin] = await Promise.all([
      person(Role.HR),
      person(Role.HR),
      person(Role.ADMIN),
    ]);
  });

  afterAll(() => server?.stop());

  const person: TestServer['person'] = (...args) => server.person(...args);
  const call: TestServer['call'] = (...args) => server.call(...args);
  const attended: TestServer['attended'] = (...args) => server.attended(...args);

  /** An employee with 6 days of every paid leave type. */
  async function employee(allowed = 6, year = YEAR): Promise<Person> {
    const created = await person();
    // Not through the API, because its request limit would stop the tests.
    await prisma.leaveBalance.createMany({
      data: [LeaveType.CASUAL, LeaveType.SICK, LeaveType.EARNED].map((leaveType) => ({
        id: ulid(),
        employeeId: created.id,
        leaveType,
        year,
        totalAllowed: allowed,
      })),
    });
    return created;
  }

  async function checkIn(who: Person) {
    const form = new FormData();
    form.set('lat', '19.076');
    form.set('lng', '72.877');
    form.set('accuracy', '10');
    form.set('deviceId', 'dev-1');
    form.set('selfie', new Blob([Buffer.from('image')], { type: 'image/webp' }), 'selfie.webp');
    const response = await fetch(`${baseUrl}/attendance/check-in`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${who.token}` },
      body: form,
    });
    return { status: response.status, body: (await response.json()) as any };
  }

  const request = (startDate: string, endDate = startDate, extra: object = {}) => ({
    type: LeaveType.CASUAL,
    startDate,
    endDate,
    reason: 'Family function',
    ...extra,
  });
  const halfDay = (date: string, halfDaySession = 'FIRST_HALF', extra: object = {}) =>
    request(date, date, { isHalfDay: true, halfDaySession, ...extra });
  const apply = (who: Person, body: object) => call(who, 'POST', '/leaves', body);
  const decide = (who: Person, id: string, action: string, body: object = {}) =>
    call(who, 'PATCH', `/leaves/${id}/${action}`, body);

  async function approvedLeave(who: Person, body: object): Promise<string> {
    const applied = await apply(who, body);
    expect(applied).toMatchObject({ status: 201 });
    expect(await decide(hr, applied.data.id, 'approve')).toMatchObject({ status: 200 });
    return applied.data.id;
  }

  async function balance(who: Person, leaveType: LeaveType = LeaveType.CASUAL, year = YEAR) {
    const reply = await call(who, 'GET', `/leaves/balances/${who.id}?year=${year}`);
    return reply.data.find((b: { leaveType: string }) => b.leaveType === leaveType);
  }

  const leaveDays = async (who: Person) =>
    (
      await prisma.attendance.findMany({
        where: { employeeId: who.id, status: AttendanceStatus.LEAVE, deletedAt: null },
        orderBy: { date: 'asc' },
      })
    ).map((a) => a.date.toISOString().slice(0, 10));

  describe('applying', () => {
    it.each([LeaveType.SICK, LeaveType.CASUAL, LeaveType.EARNED])(
      'keeps days of %s leave aside while the request waits, and uses them when approved',
      async (type) => {
        const who = await employee();
        const applied = await apply(who, request('2027-01-04', '2027-01-05', { type }));
        expect(applied).toMatchObject({
          status: 201,
          data: { type, days: 2, status: 'PENDING', reason: 'Family function' },
        });
        expect(await balance(who, type)).toMatchObject({ used: 0, pending: 2, available: 4 });

        await decide(hr, applied.data.id, 'approve', { reviewNote: 'Enjoy' });
        expect(await balance(who, type)).toMatchObject({ used: 2, pending: 0, available: 4 });
        expect(await leaveDays(who)).toEqual(['2027-01-04', '2027-01-05']);
      },
    );

    it('takes unpaid leave without any allowance and never touches paid balances', async () => {
      const who = await person();
      await approvedLeave(who, request('2027-01-04', '2027-01-08', { type: 'UNPAID' }));
      expect(await prisma.leaveBalance.count({ where: { employeeId: who.id } })).toBe(0);
    });

    it('does not count Sundays, public holidays and company holidays', async () => {
      const who = await employee(20);
      await prisma.companyHoliday.create({
        data: { id: ulid(), name: 'Founders Day', date: day('2027-01-29'), createdBy: hr.id },
      });
      // Sat 23 to Sat 30: without Sun 24, Tue 26 (Republic Day) and Fri 29.
      const applied = await apply(who, request('2027-01-23', '2027-01-30'));
      expect(applied.data.days).toBe(5);

      const preview = await call(who, 'POST', '/leaves/preview', {
        type: 'CASUAL',
        startDate: '2027-01-23',
        endDate: '2027-01-30',
      });
      expect(preview.data).toMatchObject({ days: 5, daysOff: 3 });

      await decide(hr, applied.data.id, 'approve');
      expect(await leaveDays(who)).toEqual([
        '2027-01-23',
        '2027-01-25',
        '2027-01-27',
        '2027-01-28',
        '2027-01-30',
      ]);
      await prisma.companyHoliday.deleteMany();
    });

    it('refuses leave that only covers days off', async () => {
      const who = await employee();
      expect(await apply(who, request('2027-01-03'))).toMatchObject({
        status: 400,
        error: { code: 'NO_WORKING_DAYS' },
      });
    });

    it('refuses more paid leave than what is left, counting waiting requests', async () => {
      const who = await employee(3);
      expect((await apply(who, request('2027-01-04', '2027-01-05'))).status).toBe(201);
      expect(await apply(who, request('2027-01-06', '2027-01-07'))).toMatchObject({
        status: 409,
        error: { code: 'INSUFFICIENT_LEAVE_BALANCE' },
      });
      expect((await apply(who, request('2027-01-06'))).status).toBe(201);
    });

    it('refuses paid leave before HR has set an allowance', async () => {
      expect(await apply(await person(), request('2027-01-04'))).toMatchObject({
        status: 409,
        error: { code: 'LEAVE_ALLOWANCE_NOT_SET' },
      });
    });

    it('takes leave over New Year from both years', async () => {
      const who = await employee();
      const newYear = request('2027-12-30', '2028-01-01');
      expect((await apply(who, newYear)).error?.code).toBe('LEAVE_ALLOWANCE_NOT_SET');
      await call(hr, 'PUT', `/leaves/balances/${who.id}`, {
        leaveType: 'CASUAL',
        year: 2028,
        totalAllowed: 6,
      });
      const id = await approvedLeave(who, newYear);
      expect(await balance(who)).toMatchObject({ used: 2 });
      expect(await balance(who, LeaveType.CASUAL, 2028)).toMatchObject({ used: 1 });
      await decide(hr, id, 'cancel', { reason: 'Plans changed' });
      expect(await balance(who)).toMatchObject({ used: 0 });
      expect(await balance(who, LeaveType.CASUAL, 2028)).toMatchObject({ used: 0 });
    });

    it('accepts past dates, but not days that were worked', async () => {
      const who = await employee();
      await call(hr, 'PUT', `/leaves/balances/${who.id}`, {
        leaveType: 'SICK',
        year: 2026,
        totalAllowed: 6,
      });
      await attended(who, '2026-12-02');
      const sick = { type: 'SICK' };
      expect((await apply(who, request('2026-12-01', '2026-12-01', sick))).status).toBe(201);
      expect(await apply(who, request('2026-12-02', '2026-12-03', sick))).toMatchObject({
        status: 409,
        error: { code: 'LEAVE_ATTENDANCE_CONFLICT' },
      });
    });

    it('refuses overlapping leave, but lets rejected and cancelled leave be repeated', async () => {
      const who = await employee();
      const first = await apply(who, request('2027-01-04', '2027-01-06'));
      expect(await apply(who, request('2027-01-06', '2027-01-07'))).toMatchObject({
        status: 409,
        error: { code: 'OVERLAPPING_LEAVE' },
      });
      await decide(hr, first.data.id, 'reject', { reviewNote: 'Audit week' });
      const second = await apply(who, request('2027-01-04', '2027-01-06'));
      expect(second.status).toBe(201);
      await decide(who, second.data.id, 'cancel');
      expect((await apply(who, request('2027-01-04'))).status).toBe(201);
    });

    it.each([
      ['a missing reason', { reason: ' ' }],
      ['a date that does not exist', { startDate: '2027-02-31', endDate: '2027-03-02' }],
      ['an end before the start', { startDate: '2027-01-08' }],
      ['another date format', { startDate: '04-01-2027' }],
      ['an unknown leave type', { type: 'HOLIDAY' }],
      ['more than a year', { type: 'UNPAID', endDate: '2029-01-04' }],
      ['a half day without a half', { isHalfDay: true }],
      ['another person', { employeeId: 'someone' }],
      ['an own status', { status: 'APPROVED' }],
    ])('refuses %s', async (_name, change) => {
      const who = await person();
      expect((await apply(who, { ...request('2027-01-04'), ...change })).status).toBe(400);
    });
  });

  describe('half days', () => {
    it('counts 0.5 and leaves the other half free for a check-in', async () => {
      const who = await employee();
      const id = await approvedLeave(who, halfDay('2027-01-04'));
      expect(await balance(who)).toMatchObject({ used: 0.5, available: 5.5 });
      expect(await prisma.attendance.count({ where: { employeeId: who.id } })).toBe(0);
      await decide(hr, id, 'cancel', { reason: 'Not needed' });
      expect(await balance(who)).toMatchObject({ used: 0, available: 6 });
    });

    it('allows both halves of a day, but not the same half or the full day', async () => {
      const who = await employee();
      expect((await apply(who, halfDay('2027-01-04', 'FIRST_HALF'))).status).toBe(201);
      expect((await apply(who, halfDay('2027-01-04', 'FIRST_HALF'))).status).toBe(409);
      expect((await apply(who, request('2027-01-04'))).status).toBe(409);
      expect((await apply(who, halfDay('2027-01-04', 'SECOND_HALF'))).status).toBe(201);
    });

    it('lets the employee check in for the other half without being late', async () => {
      const who = await person();
      const shift = await prisma.shift.create({
        data: { id: ulid(), code: ulid(), name: 'Night', startTime: '00:00', endTime: '09:00', graceMinutes: 0 },
      });
      await prisma.user.update({ where: { id: who.id }, data: { shiftId: shift.id } });
      const half = (halfDaySession: 'FIRST_HALF' | 'SECOND_HALF') =>
        prisma.leave.create({
          data: {
            id: ulid(),
            employeeId: who.id,
            type: 'CASUAL',
            startDate: day(today),
            endDate: day(today),
            isHalfDay: true,
            halfDaySession,
            days: 0.5,
            countedDates: [today],
            status: 'APPROVED',
          },
        });

      await half('FIRST_HALF');
      expect((await call(who, 'GET', '/attendance/today')).data).toMatchObject({
        state: 'NOT_CHECKED_IN',
        halfDayLeave: 'FIRST_HALF',
      });
      const result = await checkIn(who);
      expect(result).toMatchObject({ status: 201, body: { data: { status: 'PRESENT' } } });

      // With both halves off there is nothing left to work.
      await prisma.attendance.deleteMany({ where: { employeeId: who.id } });
      await half('SECOND_HALF');
      expect((await call(who, 'GET', '/attendance/today')).data.state).toBe('ON_LEAVE');
      expect((await checkIn(who)).status).toBe(409);
    });
  });

  describe('cancelling and shortening', () => {
    it('withdraws a waiting request at once', async () => {
      const who = await employee();
      const applied = await apply(who, request('2027-01-04'));
      expect(await decide(who, applied.data.id, 'cancel')).toMatchObject({
        status: 200,
        data: { status: 'CANCELLED', cancelledBy: who.id },
      });
      expect(await balance(who)).toMatchObject({ used: 0, pending: 0, available: 6 });
    });

    it('only asks HR when the leave is already approved', async () => {
      const who = await employee();
      const id = await approvedLeave(who, request('2027-01-04', '2027-01-05'));
      expect((await decide(who, id, 'cancel')).status).toBe(400);
      expect(await decide(who, id, 'cancel', { reason: 'Trip is off' })).toMatchObject({
        status: 200,
        data: { status: 'APPROVED', cancelRequestReason: 'Trip is off' },
      });
      expect((await decide(who, id, 'cancel', { reason: 'Again' })).status).toBe(409);
      expect(await balance(who)).toMatchObject({ used: 2 });

      const waiting = await call(hr, 'GET', '/leaves?cancelRequested=true&limit=100');
      expect(waiting.data.items.map((l: { id: string }) => l.id)).toContain(id);

      await decide(hr, id, 'decline-cancel', { reviewNote: 'Already replaced' });
      expect(await balance(who)).toMatchObject({ used: 2 });
      await decide(who, id, 'cancel', { reason: 'Please' });
      expect(await decide(hr, id, 'cancel', { reason: 'Agreed' })).toMatchObject({
        status: 200,
        data: { status: 'CANCELLED', cancelReason: 'Agreed' },
      });
      expect(await balance(who)).toMatchObject({ used: 0, available: 6 });
    });

    it('leaves cancelled dates open instead of absent, and keeps the record', async () => {
      const who = await employee();
      const id = await approvedLeave(who, request('2027-01-04', '2027-01-05'));
      await decide(hr, id, 'cancel', { reason: 'Not needed' });
      const records = await prisma.attendance.findMany({ where: { employeeId: who.id } });
      expect(records).toHaveLength(2);
      expect(records.every((r) => r.deletedAt !== null)).toBe(true);
      const visible = await call(who, 'GET', '/attendance?month=1&year=2027');
      expect(visible.data.items).toEqual([]);
      // The same days can be taken again.
      await approvedLeave(who, request('2027-01-04'));
      expect(await leaveDays(who)).toEqual(['2027-01-04']);
    });

    it('gives back only the days that were cut off', async () => {
      const who = await employee();
      // Fri 8 to Wed 13, without Sunday.
      const id = await approvedLeave(who, request('2027-01-08', '2027-01-13'));
      expect(await balance(who)).toMatchObject({ used: 5 });
      expect(
        await decide(hr, id, 'shorten', {
          startDate: '2027-01-08',
          endDate: '2027-01-11',
          reason: 'Came back early',
        }),
      ).toMatchObject({ status: 200, data: { days: 3, status: 'APPROVED' } });
      expect(await balance(who)).toMatchObject({ used: 3, available: 3 });
      expect(await leaveDays(who)).toEqual(['2027-01-08', '2027-01-09', '2027-01-11']);

      await decide(hr, id, 'cancel', { reason: 'All of it' });
      expect(await balance(who)).toMatchObject({ used: 0, available: 6 });
    });

    it.each([
      ['longer', '2027-01-04', '2027-01-08'],
      ['the same', '2027-01-04', '2027-01-06'],
      ['somewhere else', '2027-01-11', '2027-01-12'],
    ])('does not make leave %s', async (_name, startDate, endDate) => {
      const who = await employee();
      const id = await approvedLeave(who, request('2027-01-04', '2027-01-06'));
      const reply = await decide(hr, id, 'shorten', { startDate, endDate, reason: 'Test' });
      expect(reply.status).toBe(400);
      expect(await balance(who)).toMatchObject({ used: 3 });
    });

    it('gives back what was charged even if a holiday was added afterwards', async () => {
      const who = await employee();
      const id = await approvedLeave(who, request('2027-01-04', '2027-01-06'));
      await prisma.companyHoliday.create({
        data: { id: ulid(), name: 'Late holiday', date: day('2027-01-05'), createdBy: hr.id },
      });
      await decide(hr, id, 'cancel', { reason: 'Not needed' });
      expect(await balance(who)).toMatchObject({ used: 0 });
      await prisma.companyHoliday.deleteMany();
    });
  });

  describe('who may do what', () => {
    it('does not let anyone decide about their own leave', async () => {
      for (const who of [hr, admin]) {
        const applied = await apply(who, request('2027-01-04', '2027-01-04', { type: 'UNPAID' }));
        expect(applied.status).toBe(201);
        const { id } = applied.data;
        expect((await decide(who, id, 'approve')).status).toBe(403);
        expect((await decide(who, id, 'reject', { reviewNote: 'x' })).status).toBe(403);
        expect((await decide(otherHr, id, 'approve')).status).toBe(200);
        const shorter = { startDate: '2027-01-04', endDate: '2027-01-04', reason: 'x' };
        expect((await decide(who, id, 'shorten', shorter)).status).toBe(403);
        // Even HR can only ask for a cancellation of their own approved leave.
        const asked = await decide(who, id, 'cancel', { reason: 'x' });
        expect(asked.data.status).toBe('APPROVED');
        expect((await decide(who, id, 'decline-cancel', { reviewNote: 'x' })).status).toBe(403);
      }
    });

    it('lets an admin approve the leave of HR', async () => {
      const applied = await apply(hr, request('2027-01-06', '2027-01-06', { type: 'UNPAID' }));
      expect(await decide(admin, applied.data.id, 'approve')).toMatchObject({
        status: 200,
        data: { status: 'APPROVED', reviewer: { id: admin.id } },
      });
    });

    it('does not let HR or an admin set their own allowance', async () => {
      const allowance = { leaveType: 'CASUAL', year: 2030, totalAllowed: 30 };
      expect((await call(hr, 'PUT', `/leaves/balances/${hr.id}`, allowance)).status).toBe(403);
      await call(hr, 'PUT', '/leaves/balances', allowance);
      expect(await balance(hr, LeaveType.CASUAL, 2030)).toMatchObject({ isSet: false });
      expect((await call(admin, 'PUT', `/leaves/balances/${hr.id}`, allowance)).status).toBe(200);
      expect((await call(admin, 'PUT', `/leaves/balances/${admin.id}`, allowance)).status).toBe(403);
    });

    it('shows a supervisor only the own team, and never lets a supervisor decide', async () => {
      const supervisor = await person(Role.SUPERVISOR);
      const member = await employee();
      const stranger = await employee();
      await prisma.supervisorTeam.create({
        data: { id: ulid(), supervisorId: supervisor.id, employeeId: member.id },
      });
      const memberLeave = (await apply(member, request('2027-01-04'))).data.id;
      const strangerLeave = (await apply(stranger, request('2027-01-04'))).data.id;

      const team = await call(supervisor, 'GET', '/leaves');
      expect(team.data.items.map((l: { id: string }) => l.id)).toEqual([memberLeave]);
      expect((await call(supervisor, 'GET', `/leaves/${memberLeave}`)).status).toBe(200);
      expect((await call(supervisor, 'GET', `/leaves/${strangerLeave}`)).status).toBe(403);
      expect((await call(supervisor, 'GET', `/leaves?employeeId=${stranger.id}`)).status).toBe(403);
      expect((await call(supervisor, 'GET', `/leaves/balances/${stranger.id}`)).status).toBe(403);
      expect((await call(supervisor, 'GET', '/leaves/balances')).status).toBe(403);

      for (const action of ['approve', 'reject', 'shorten', 'decline-cancel', 'cancel']) {
        const body =
          action === 'shorten'
            ? { startDate: '2027-01-04', endDate: '2027-01-04', reason: 'x' }
            : action === 'approve'
              ? {}
              : action === 'cancel'
                ? { reason: 'x' }
                : { reviewNote: 'x' };
        expect((await decide(supervisor, memberLeave, action, body)).status).toBe(403);
      }
      const allowance = { leaveType: 'CASUAL', year: YEAR, totalAllowed: 9 };
      expect(
        (await call(supervisor, 'PUT', `/leaves/balances/${member.id}`, allowance)).status,
      ).toBe(403);

      // Supervisors have leave and attendance of their own as well.
      expect(
        (await apply(supervisor, request('2027-01-04', '2027-01-04', { type: 'UNPAID' }))).status,
      ).toBe(201);
      const own = await call(supervisor, 'GET', `/leaves?employeeId=${supervisor.id}`);
      expect(own.data.items).toHaveLength(1);
      expect((await call(supervisor, 'GET', `/leaves/balances/${supervisor.id}`)).status).toBe(200);
      expect((await call(supervisor, 'GET', `/attendance?employeeId=${supervisor.id}`)).status).toBe(200);
      expect((await call(supervisor, 'GET', `/attendance?employeeId=${stranger.id}`)).status).toBe(403);
    });

    it('does not let an employee see or change the leave of someone else', async () => {
      const owner = await employee();
      const nosy = await employee();
      const { id } = (await apply(owner, request('2027-01-04'))).data;
      expect((await call(nosy, 'GET', `/leaves/${id}`)).status).toBe(403);
      expect((await call(nosy, 'GET', `/leaves?employeeId=${owner.id}`)).status).toBe(403);
      expect((await call(nosy, 'GET', `/leaves/balances/${owner.id}`)).status).toBe(403);
      expect((await decide(nosy, id, 'cancel', { reason: 'x' })).status).toBe(403);
      expect((await decide(nosy, id, 'approve')).status).toBe(403);
      expect((await call(nosy, 'GET', '/leaves')).data.items).toEqual([]);
      expect((await call(hr, 'GET', '/leaves/unknown')).status).toBe(404);
    });
  });

  describe('at the same time', () => {
    it('approves a request only once', async () => {
      const who = await employee();
      const { id } = (await apply(who, request('2027-01-04', '2027-01-05'))).data;
      const replies = await Promise.all(
        Array.from({ length: 8 }, (_, i) => decide(i % 2 ? hr : otherHr, id, 'approve')),
      );
      expect(replies.map((r) => r.status).sort()).toEqual([200, ...Array(7).fill(409)]);
      expect(await balance(who)).toMatchObject({ used: 2 });
      expect(
        await prisma.auditLog.count({ where: { targetId: id, action: 'LEAVE_APPROVED' } }),
      ).toBe(1);
    });

    it('lets either the leave or the check-in win, never both', async () => {
      // Also works when the tests run on a Sunday or a holiday.
      const everyDayWorks = jest
        .spyOn(app.get(HolidaysService), 'getMonthWorkingDays')
        .mockResolvedValue({ nonWorkingDates: [] } as any);
      for (let round = 0; round < 6; round++) {
        const who = await person();
        if (round % 2) await attended(who, today, { deletedAt: new Date() });
        const { id } = (await apply(who, request(today, today, { type: 'UNPAID' }))).data;
        const [approval, arrival] = await Promise.all([decide(hr, id, 'approve'), checkIn(who)]);
        expect([approval.status, arrival.status].sort()).toEqual(
          approval.status === 200 ? [200, 409] : [201, 409],
        );
        const record = await prisma.attendance.findFirstOrThrow({
          where: { employeeId: who.id, deletedAt: null },
        });
        expect(record.status === 'LEAVE').toBe(approval.status === 200);
        expect(record.deviceId === 'SYSTEM' || round % 2 === 1).toBe(
          approval.status === 200 || round % 2 === 1,
        );
      }
      for (let round = 0; round < 6; round++) {
        const who = await person();
        const unpaid = { type: 'UNPAID' };
        await approvedLeave(who, halfDay(today, 'FIRST_HALF', unpaid));
        const { id } = (await apply(who, halfDay(today, 'SECOND_HALF', unpaid))).data;
        const [approval, arrival] = await Promise.all([decide(hr, id, 'approve'), checkIn(who)]);
        expect([approval.status, arrival.status].sort()).toEqual(
          approval.status === 200 ? [200, 409] : [201, 409],
        );
      }
      everyDayWorks.mockRestore();
    });

    it('lets two people decide about each other at once', async () => {
      const unpaid = { type: 'UNPAID' };
      for (const date of ['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04']) {
        const ofHr = (await apply(hr, request(date, date, unpaid))).data.id;
        const ofOther = (await apply(otherHr, request(date, date, unpaid))).data.id;
        const replies = await Promise.all([
          decide(otherHr, ofHr, 'approve'),
          decide(hr, ofOther, 'approve'),
        ]);
        expect(replies.map((r) => r.status)).toEqual([200, 200]);
      }
    });

    it('gives the days back only once', async () => {
      const who = await employee();
      await approvedLeave(who, request('2027-01-11'));
      const id = await approvedLeave(who, request('2027-01-04', '2027-01-05'));
      const replies = await Promise.all(
        Array.from({ length: 6 }, () => decide(hr, id, 'cancel', { reason: 'x' })),
      );
      expect(replies.filter((r) => r.status === 200)).toHaveLength(1);
      expect(await balance(who)).toMatchObject({ used: 1 });
    });

    it('never lets two requests use the same days or the same balance', async () => {
      const who = await employee(3);
      const same = await Promise.all(
        Array.from({ length: 5 }, () => apply(who, request('2027-01-04', '2027-01-05'))),
      );
      expect(same.filter((r) => r.status === 201)).toHaveLength(1);
      const different = await Promise.all(
        ['06', '07', '08', '11'].map((d) => apply(who, request(`2027-01-${d}`))),
      );
      expect(different.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await balance(who)).toMatchObject({ pending: 3, available: 0 });
    });

    it('answers a repeated request with the first result, but never to someone else', async () => {
      const who = await employee();
      const key = { 'x-idempotency-key': ulid() };
      const replies = await Promise.all(
        Array.from({ length: 4 }, () =>
          call(who, 'POST', '/leaves', request('2027-01-04'), key),
        ),
      );
      expect(new Set(replies.map((r) => r.data?.id)).size).toBe(1);
      expect(await prisma.leave.count({ where: { employeeId: who.id } })).toBe(1);

      const other = await call(await employee(), 'POST', '/leaves', request('2027-01-04'), key);
      expect(other).toMatchObject({ status: 409, error: { code: 'IDEMPOTENCY_KEY_REUSED' } });
      expect(JSON.stringify(other)).not.toContain(who.id);
    });
  });

  describe('allowances', () => {
    it('gives people with older leave but no allowance their days too', async () => {
      const who = await person();
      await prisma.leaveBalance.create({
        data: { id: ulid(), employeeId: who.id, leaveType: 'EARNED', year: 2031, used: 1 },
      });
      expect(await balance(who, LeaveType.EARNED, 2031)).toMatchObject({ isSet: false, used: 1 });
      const allowance = { leaveType: 'EARNED', year: 2031, totalAllowed: 12 };
      await call(hr, 'PUT', '/leaves/balances', allowance);
      expect(await balance(who, LeaveType.EARNED, 2031)).toMatchObject({
        isSet: true,
        available: 11,
      });
    });

    it('sets everyone who has none and keeps what was set by hand', async () => {
      const special = await person();
      const usual = await person();
      const allowance = { leaveType: 'SICK', year: 2029, totalAllowed: 7.5 };
      await call(hr, 'PUT', `/leaves/balances/${special.id}`, { ...allowance, totalAllowed: 12 });
      const reply = await call(admin, 'PUT', '/leaves/balances', allowance);
      expect(reply.data.alreadySet).toBe(1);
      expect(await balance(special, LeaveType.SICK, 2029)).toMatchObject({ totalAllowed: 12 });
      expect(await balance(usual, LeaveType.SICK, 2029)).toMatchObject({ totalAllowed: 7.5 });
    });

    it('refuses an allowance below what is used, and odd values', async () => {
      const who = await employee();
      await approvedLeave(who, request('2027-01-04', '2027-01-05'));
      const set = (change: object) =>
        call(hr, 'PUT', `/leaves/balances/${who.id}`, {
          leaveType: 'CASUAL',
          year: YEAR,
          totalAllowed: 6,
          ...change,
        });
      expect((await set({ totalAllowed: 1 })).status).toBe(409);
      expect((await set({ totalAllowed: 2.3 })).status).toBe(400);
      expect((await set({ totalAllowed: -1 })).status).toBe(400);
      expect((await set({ leaveType: 'UNPAID' })).status).toBe(400);
      expect((await set({ totalAllowed: 2 })).status).toBe(200);
    });

    it('lists people with their balances for HR', async () => {
      const who = await person(Role.EMPLOYEE, { name: 'Findable Person' });
      const reply = await call(hr, 'GET', `/leaves/balances?year=${YEAR}&search=findable`);
      expect(reply.data.items).toEqual([
        expect.objectContaining({
          id: who.id,
          balances: ['CASUAL', 'SICK', 'EARNED'].map((leaveType) =>
            expect.objectContaining({ leaveType, isSet: false, available: 0 }),
          ),
        }),
      ]);
    });
  });

  it('gives covered attendance the status it had before', async () => {
    const who = await employee();
    const id = await approvedLeave(who, request('2027-01-11', '2027-01-14'));
    // The old server let leave cover days that were really worked.
    const covered = async (date: string, data: object) => {
      await prisma.attendance.deleteMany({ where: { employeeId: who.id, date: day(date) } });
      return attended(who, date, { status: 'LEAVE', ...data });
    };
    const records = [
      await covered('2027-01-11', { workDurationMin: 540 }),
      await covered('2027-01-12', { workDurationMin: 120 }),
      await covered('2027-01-13', { workDurationMin: 540 }),
    ];
    await prisma.auditLog.create({
      data: {
        id: ulid(),
        userId: hr.id,
        role: 'HR',
        action: 'ATTENDANCE_MANUAL_UPDATE',
        module: 'ATTENDANCE',
        targetId: records[2].id,
        meta: { newStatus: 'ABSENT' },
      },
    });
    await decide(hr, id, 'cancel', { reason: 'x' });
    const after = await prisma.attendance.findMany({
      where: { employeeId: who.id, deletedAt: null },
      orderBy: { date: 'asc' },
    });
    expect(after.map((a) => a.status)).toEqual(['PRESENT', 'HALF_DAY', 'ABSENT']);
  });

  it('keeps the whole history of a leave', async () => {
    const who = await employee();
    const id = await approvedLeave(who, request('2027-01-04', '2027-01-06'));
    await decide(hr, id, 'shorten', {
      startDate: '2027-01-04',
      endDate: '2027-01-05',
      reason: 'Back early',
    });
    await decide(who, id, 'cancel', { reason: 'Not needed at all' });
    await decide(otherHr, id, 'cancel', { reason: 'Fine' });

    const { data } = await call(who, 'GET', `/leaves/${id}`);
    expect(data.history.map((h: { action: string }) => h.action)).toEqual([
      'LEAVE_SUBMITTED',
      'LEAVE_APPROVED',
      'LEAVE_SHORTENED',
      'LEAVE_CANCEL_REQUESTED',
      'LEAVE_CANCELLED',
    ]);
    expect(data.history[2]).toMatchObject({ note: 'Back early', days: 2, endDate: '2027-01-05' });
    const logs = await prisma.auditLog.findMany({
      where: { targetId: id },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((l) => l.userId)).toEqual([who.id, hr.id, hr.id, who.id, otherHr.id]);
    expect(logs[2].meta).toMatchObject({ previousEndDate: '2027-01-06', previousDays: 3 });
  });

  describe('attendance', () => {
    it('cannot turn a leave day into a worked day', async () => {
      const who = await employee();
      await approvedLeave(who, request('2027-01-04'));
      const record = await prisma.attendance.findFirstOrThrow({ where: { employeeId: who.id } });
      const form = new FormData();
      form.set('lat', '19.076');
      form.set('lng', '72.877');
      form.set('accuracy', '10');
      form.set('selfie', new Blob([Buffer.from('image')], { type: 'image/webp' }), 'selfie.webp');
      const response = await fetch(`${baseUrl}/attendance/${record.id}/check-out`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${who.token}` },
        body: form,
      });
      expect(response.status).toBe(404);
      const manual = await call(hr, 'PATCH', `/attendance/${record.id}/manual-update`, {
        status: 'PRESENT',
        reason: 'x',
      });
      expect(manual.status).toBe(400);
      expect(await leaveDays(who)).toEqual(['2027-01-04']);
    });

    it('counts people on leave once in the reports', async () => {
      const supervisor = await person(Role.SUPERVISOR);
      const [away, inHalves, missing] = [await employee(), await employee(), await employee()];
      for (const member of [away, inHalves, missing]) {
        await prisma.supervisorTeam.create({
          data: { id: ulid(), supervisorId: supervisor.id, employeeId: member.id },
        });
      }
      await approvedLeave(away, request('2027-01-18'));
      await approvedLeave(inHalves, halfDay('2027-01-18', 'FIRST_HALF'));
      await approvedLeave(inHalves, halfDay('2027-01-18', 'SECOND_HALF'));
      const summary = await call(supervisor, 'GET', '/reports/supervisor-summary?date=2027-01-18');
      expect(summary.data).toMatchObject({ onLeaveToday: 2, notCheckedIn: 1 });
      const daily = await call(hr, 'GET', '/reports/daily?date=2027-01-18');
      expect(daily.data.checkedInNow).toBe(0);
      const absent = await call(
        hr,
        'GET',
        '/reports/daily/details?category=absentToday&date=2027-01-18',
      );
      const absentIds = absent.data.items.map((p: { id: string }) => p.id);
      expect(absentIds).toContain(missing.id);
      expect(absentIds).not.toContain(inHalves.id);
      expect(absentIds).toHaveLength(daily.data.absentToday);
    });
  });

  describe('payroll', () => {
    /** November 2026 has 24 working days, so a day of 24,000 is worth 1,000. */
    async function salaried(): Promise<Person> {
      const who = await employee(6, 2026);
      await prisma.salaryConfig.create({
        data: {
          id: ulid(),
          employeeId: who.id,
          salaryType: 'MONTHLY_FIXED',
          monthlySalary: 24000,
          effectiveFrom: day('2026-01-01'),
          createdBy: admin.id,
        },
      });
      return who;
    }
    async function runNovember(who = hr) {
      const batch = await call(who, 'POST', '/payroll/generate', { month: 11, year: 2026 });
      expect(batch.status).toBe(201);
      return batch.data.id as string;
    }
    const payOf = (batchId: string, who: Person) =>
      prisma.payrollSnapshot.findFirstOrThrow({ where: { batchId, employeeId: who.id } });

    it('deducts unpaid leave once, and nothing for paid, rejected or cancelled leave', async () => {
      const paid = await salaried();
      await approvedLeave(paid, request('2026-11-06', '2026-11-09'));
      const paidHalf = await salaried();
      await approvedLeave(paidHalf, halfDay('2026-11-05'));
      await attended(paidHalf, '2026-11-05', { status: 'HALF_DAY' });
      const unpaid = await salaried();
      await approvedLeave(unpaid, request('2026-11-06', '2026-11-09', { type: 'UNPAID' }));
      const unpaidHalf = await salaried();
      await approvedLeave(unpaidHalf, halfDay('2026-11-05', 'SECOND_HALF', { type: 'UNPAID' }));
      await attended(unpaidHalf, '2026-11-05', { status: 'HALF_DAY' });
      const halfAndAbsent = await salaried();
      await approvedLeave(halfAndAbsent, halfDay('2026-11-05'));
      await attended(halfAndAbsent, '2026-11-05', { status: 'ABSENT' });
      const cancelled = await salaried();
      const id = await approvedLeave(cancelled, request('2026-11-05', '2026-11-06', { type: 'UNPAID' }));
      await decide(hr, id, 'cancel', { reason: 'x' });
      const rejected = await salaried();
      const asked = await apply(rejected, request('2026-11-05', '2026-11-05', { type: 'UNPAID' }));
      await decide(hr, asked.data.id, 'reject', { reviewNote: 'x' });

      const everyone = [paid, paidHalf, unpaid, unpaidHalf, halfAndAbsent, cancelled, rejected];
      for (const who of everyone) await server.attendedNovember(who);

      const batchId = await runNovember();
      const pay = async (who: Person) => {
        const row = await payOf(batchId, who);
        return [row.leaveDays, row.unpaidLeaveDays, row.presentDays, Number(row.netPayable)];
      };
      expect((await payOf(batchId, paid)).workingDays).toBe(24);
      expect(await pay(paid)).toEqual([3, 0, 21, 24000]);
      expect(await pay(paidHalf)).toEqual([0.5, 0, 23.5, 24000]);
      expect(await pay(unpaid)).toEqual([0, 3, 21, 21000]);
      expect(await pay(unpaidHalf)).toEqual([0, 0.5, 23.5, 23500]);
      expect(await pay(halfAndAbsent)).toEqual([0.5, 0, 23, 23500]);
      expect(await pay(cancelled)).toEqual([0, 0, 24, 24000]);
      expect(await pay(rejected)).toEqual([0, 0, 24, 24000]);
    });

    it('never changes a finalized payroll; a new draft has the correction', async () => {
      const who = await salaried();
      const id = await approvedLeave(who, request('2026-11-05', '2026-11-06', { type: 'UNPAID' }));
      await server.attendedNovember(who);
      const first = await runNovember();
      expect((await call(hr, 'PATCH', `/payroll/${first}/finalize`)).status).toBe(200);
      const before = await payOf(first, who);

      const reply = await decide(hr, id, 'shorten', {
        startDate: '2026-11-05',
        endDate: '2026-11-05',
        reason: 'Worked on the 6th',
      });
      expect(reply.data.finalizedPayrollMonths).toEqual(['2026-11']);
      expect(await payOf(first, who)).toEqual(before);

      // The 6th is a normal working day again, so the attendance decides about it.
      await server.attendedNovember(who);
      const second = await runNovember(admin);
      expect(Number((await payOf(second, who)).netPayable)).toBe(23000);
      expect(
        (await prisma.payrollBatch.findUniqueOrThrow({ where: { id: first } })).status,
      ).toBe(PayrollBatchStatus.FINALIZED);
    });
  });
});
