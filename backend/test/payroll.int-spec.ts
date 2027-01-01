import { LeaveType, PayrollBatchStatus, Role, SalaryType } from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../src/prisma/prisma.service';
import * as payslip from '../src/modules/payroll/payslip-pdf';
import { day, Person, startTestServer, TestServer } from './test-server';

/** November 2026 has 24 working days, so a day of a 24,000 salary is worth 1,000. */
describe('Payroll (integration)', () => {
  let server: TestServer;
  let prisma: PrismaService;
  let hr: Person;
  let otherHr: Person;
  let admin: Person;
  const november = { month: 11, year: 2026 };

  beforeAll(async () => {
    server = await startTestServer();
    prisma = server.prisma;
  });
  afterAll(() => server?.stop());

  // Every payroll takes in everyone, so each test starts with an empty company.
  beforeEach(async () => {
    await server.emptyDatabase();
    [hr, otherHr, admin] = [
      await server.person(Role.HR),
      await server.person(Role.HR),
      await server.person(Role.ADMIN),
    ];
  });
  afterEach(() => jest.restoreAllMocks());

  const call: TestServer['call'] = (...args) => server.call(...args);

  async function salary(who: Person, amount = 24000, from = '2026-01-01', isDaily = false) {
    await prisma.salaryConfig.create({
      data: {
        id: ulid(),
        employeeId: who.id,
        salaryType: isDaily ? SalaryType.DAILY_WAGE : SalaryType.MONTHLY_FIXED,
        [isDaily ? 'dailyRate' : 'monthlySalary']: amount,
        effectiveFrom: day(from),
        createdBy: admin.id,
      },
    });
  }
  async function salaried(role: Role = Role.EMPLOYEE, data: object = {}): Promise<Person> {
    const who = await server.person(role, data);
    await salary(who);
    return who;
  }
  /** Someone with a full month, or a month without the given days. */
  async function worker(without: string[] = [], data: object = {}): Promise<Person> {
    const who = await salaried(Role.EMPLOYEE, data);
    await server.attendedNovember(who, without);
    return who;
  }
  const approvedLeave = (who: Person, from: string, to: string, type: LeaveType) =>
    prisma.leave.create({
      data: {
        id: ulid(),
        employeeId: who.id,
        type,
        startDate: day(from),
        endDate: day(to),
        status: 'APPROVED',
      },
    });

  const generate = (who = hr, body: object = november, headers = {}) =>
    call(who, 'POST', '/payroll/generate', body, headers);
  async function draft(who = hr) {
    const reply = await generate(who);
    expect(reply).toMatchObject({ status: 201, data: { status: 'DRAFT' } });
    return reply.data;
  }
  const finalize = (id: string, who = hr) => call(who, 'PATCH', `/payroll/${id}/finalize`);
  async function finalized(who = hr) {
    const batch = await draft(who);
    expect(await finalize(batch.id, who)).toMatchObject({
      status: 200,
      data: { status: 'FINALIZED' },
    });
    return batch.id as string;
  }
  const rowOf = (batch: any, who: Person) =>
    batch.snapshots.find((s: any) => s.employeeId === who.id);
  const netOf = (batch: any, who: Person) => Number(rowOf(batch, who).netPayable);
  const stored = (batchId: string) =>
    prisma.payrollBatch.findUniqueOrThrow({
      where: { id: batchId },
      include: { snapshots: { orderBy: { id: 'asc' } } },
    });

  describe('calculation', () => {
    it('deducts missing days, unpaid leave and nothing else', async () => {
      const full = await worker();
      const never = await salaried();
      const missing = await worker(['2026-11-03', '2026-11-04']);
      const paid = await worker(['2026-11-06', '2026-11-07', '2026-11-09']);
      await approvedLeave(paid, '2026-11-06', '2026-11-09', 'CASUAL');
      const unpaid = await worker(['2026-11-06', '2026-11-07', '2026-11-09']);
      await approvedLeave(unpaid, '2026-11-06', '2026-11-09', 'UNPAID');

      const batch = await draft();
      expect(rowOf(batch, full)).toMatchObject({ workingDays: 24, presentDays: 24 });
      expect(netOf(batch, full)).toBe(24000);
      expect(netOf(batch, never)).toBe(0);
      expect(netOf(batch, missing)).toBe(22000);
      expect(rowOf(batch, paid)).toMatchObject({ leaveDays: 3, absentDays: 0 });
      expect(netOf(batch, paid)).toBe(24000);
      const row = rowOf(batch, unpaid);
      expect([row.absentDays, row.unpaidLeaveDays]).toEqual([0, 3]);
      expect([row.absenceDeduction, row.unpaidLeaveDeduction, row.netPayable].map(Number)).toEqual([
        0, 3000, 21000,
      ]);
    });

    it('takes in HR, supervisors and people who left during the month, each once', async () => {
      const boss = await salaried(Role.HR);
      const supervisor = await salaried(Role.SUPERVISOR);
      const left = await worker([], { isActive: false, exitDate: day('2026-11-14') });
      const joined = await worker([], { dateOfJoining: day('2026-11-16') });
      const deactivated = await salaried(Role.EMPLOYEE, { isActive: false });
      const longGone = await salaried(Role.EMPLOYEE, { exitDate: day('2026-08-31') });
      const noSalary = await server.person();
      await salary(admin);
      await server.attendedNovember(boss);
      await server.attendedNovember(supervisor);

      const batch = await draft();
      expect(batch.snapshots.map((s: any) => s.employeeId).sort()).toEqual(
        [boss, supervisor, left, joined].map((p) => p.id).sort(),
      );
      expect([boss, supervisor, left, joined].map((p) => netOf(batch, p))).toEqual([
        24000, 24000, 12000, 12000,
      ]);
      const reasons = Object.fromEntries(
        batch.excludedEmployees.map((e: any) => [e.employeeId, e.reason]),
      );
      expect(reasons).toEqual({
        [deactivated.id]: 'Deactivated without an exit date, and no attendance in this month',
        [noSalary.id]: 'Missing salary configuration for period',
        [hr.id]: 'Missing salary configuration for period',
        [otherHr.id]: 'Missing salary configuration for period',
        [admin.id]: 'Admins without attendance are not on payroll',
      });
      expect(reasons[longGone.id]).toBeUndefined();
    });

    it('starts a raise on its own date', async () => {
      const who = await worker();
      await salary(who, 36000, '2026-11-16');
      await salary(who, 99000, '2026-12-01');
      const batch = await draft();
      expect(netOf(batch, who)).toBe(30000);
      expect(rowOf(batch, who).salaryPeriods).toHaveLength(2);
    });

    it('pays a daily wage for days without a check-out', async () => {
      const who = await server.person();
      await salary(who, 800, '2026-01-01', true);
      await server.attended(who, '2026-11-02');
      await server.attended(who, '2026-11-03', { checkOutAt: null });
      const batch = await draft();
      expect(rowOf(batch, who)).toMatchObject({ presentDays: 2, missingCheckOutDays: 1 });
      expect(netOf(batch, who)).toBe(1600);
    });

    it('makes a payslip with the English name, and survives one that fails', async () => {
      const hindi = await worker([], { name: 'राहुल शर्मा', englishName: 'Rahul Sharma' });
      const other = await worker();
      const batch = await draft();
      expect(rowOf(batch, hindi)).toMatchObject({
        employee: { name: 'Rahul Sharma' },
        employeeName: 'Rahul Sharma',
        payslipKey: expect.stringContaining(batch.id),
        notes: [],
      });

      const original = payslip.createPayslipPdf;
      jest.spyOn(payslip, 'createPayslipPdf').mockImplementation(async (input) => {
        if (input.employeeName === 'Rahul Sharma') throw new Error('broken');
        return original(input);
      });
      const second = await draft();
      expect(rowOf(second, hindi).payslipKey).toBeNull();
      expect(rowOf(second, other).payslipKey).not.toBeNull();
      expect((await finalize(second.id)).error?.code).toBe('PAYROLL_PAYSLIP_MISSING');
    });
  });

  describe('missing check-outs', () => {
    it('stop finalizing until HR has added the time, which decides about the day', async () => {
      const who = await worker(['2026-11-03']);
      const open = await server.attended(who, '2026-11-03', { checkOutAt: null });
      const first = await draft();
      expect(netOf(first, who)).toBe(24000);
      const refused = await finalize(first.id);
      expect(refused).toMatchObject({
        status: 409,
        error: {
          code: 'PAYROLL_MISSING_CHECK_OUTS',
          message:
            'Missing check-outs in this month: 1. Add them under Missed Check-Outs, then generate a new draft',
        },
      });

      // 09:00 to 12:00 is less than 5 hours.
      const correction = await call(hr, 'PATCH', `/attendance/${open.id}/manual-update`, {
        checkOutAt: '2026-11-03T06:30:00.000Z',
        reason: 'Left early',
      });
      expect(correction).toMatchObject({
        status: 200,
        data: { status: 'HALF_DAY', finalizedPayrollMonths: [] },
      });
      expect((await finalize(first.id)).error?.code).toBe('PAYROLL_DRAFT_OUTDATED');
      const second = await draft();
      expect(netOf(second, who)).toBe(23500);
      expect((await finalize(second.id)).status).toBe(200);
    });
  });

  describe('finalizing', () => {
    it('happens once, however often it is asked for', async () => {
      await worker();
      const batch = await draft();
      const replies = await Promise.all([1, 2, 3].map(() => finalize(batch.id)));
      replies.push(await finalize(batch.id, otherHr));
      for (const reply of replies) {
        expect(reply).toMatchObject({ status: 200, data: { status: 'FINALIZED' } });
      }
      expect(await prisma.auditLog.count({ where: { action: 'PAYROLL_FINALIZED' } })).toBe(1);
    });

    it('accepts only the newest draft, also when both are sent at once', async () => {
      await worker();
      const old = await draft();
      const newest = await draft(otherHr);
      const [first, second] = await Promise.all([finalize(old.id), finalize(newest.id, otherHr)]);
      expect([first.status, second.status]).toEqual([409, 200]);
      expect(
        await prisma.payrollBatch.count({ where: { status: PayrollBatchStatus.FINALIZED } }),
      ).toBe(1);
    });

    it('is refused before the month is over', async () => {
      await salaried();
      const [year, month] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
        .format(new Date())
        .split('-')
        .map(Number);
      const batch = await generate(hr, { year, month });
      expect(batch).toMatchObject({ status: 201, data: { isMonthOver: false } });
      expect(await finalize(batch.data.id)).toMatchObject({
        status: 409,
        error: { code: 'PAYROLL_MONTH_NOT_OVER' },
      });
    });

    it('is refused for a draft that is out of date or empty', async () => {
      const empty = await draft();
      expect((await finalize(empty.id)).error?.code).toBe('PAYROLL_EMPTY');

      const who = await worker(['2026-11-03']);
      const batch = await draft();
      await server.attended(who, '2026-11-03');
      const review = await call(hr, 'GET', `/payroll/${batch.id}`);
      expect(review.data.changedEmployees).toEqual([
        expect.objectContaining({ employeeId: who.id, netPayable: 24000 }),
      ]);
      expect((await finalize(batch.id)).error?.code).toBe('PAYROLL_DRAFT_OUTDATED');
    });

    it('makes the payroll unchangeable, even directly in the database', async () => {
      await worker();
      const id = await finalized();
      const before = await stored(id);
      const refused = 'A finalized payroll cannot be changed';
      const batch = { where: { id } };
      const row = { where: { id: before.snapshots[0].id } };
      await expect(
        prisma.payrollBatch.update({ ...batch, data: { status: 'DRAFT' } }),
      ).rejects.toThrow(refused);
      await expect(
        prisma.payrollSnapshot.update({ ...row, data: { netPayable: 1 } }),
      ).rejects.toThrow(refused);
      await expect(prisma.payrollSnapshot.delete(row)).rejects.toThrow(refused);
      expect(await stored(id)).toEqual(before);
    });
  });

  describe('generating at the same time', () => {
    it('gives every draft its own version and files', async () => {
      await worker();
      const drafts = await Promise.all([draft(hr), draft(otherHr), draft(admin)]);
      expect(drafts.map((d) => d.version).sort()).toEqual([1, 2, 3]);
      expect(new Set(drafts.map((d) => d.snapshots[0].payslipKey)).size).toBe(3);
    });

    it('makes one draft for a request that is sent twice', async () => {
      await worker();
      const key = { 'x-idempotency-key': ulid() };
      const replies = await Promise.all([generate(hr, november, key), generate(hr, november, key)]);
      replies.push(await generate(hr, november, key));
      expect(replies.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(new Set(replies.map((r) => r.data.id)).size).toBe(1);
      expect(await prisma.payrollBatch.count()).toBe(1);
    });
  });

  describe('corrections after finalizing', () => {
    it('leave the original alone and go into a correction by an admin', async () => {
      const who = await worker(['2026-11-03']);
      const open = await server.attended(who, '2026-11-03');
      const first = await finalized();
      const original = await stored(first);

      const correction = await call(hr, 'PATCH', `/attendance/${open.id}/manual-update`, {
        checkOutAt: '2026-11-03T06:30:00.000Z',
        reason: 'Left early',
      });
      expect(correction.data.finalizedPayrollMonths).toEqual(['2026-11']);
      const review = await call(hr, 'GET', `/payroll/${first}`);
      expect(review.data.changedEmployees).toEqual([
        expect.objectContaining({ employeeId: who.id, netPayable: 23500 }),
      ]);

      expect(await generate(hr)).toMatchObject({
        status: 409,
        error: { code: 'PAYROLL_PERIOD_FINALIZED' },
      });
      const second = await draft(admin);
      expect(second).toMatchObject({ version: 2, correctsBatchId: first });
      expect(netOf(second, who)).toBe(23500);
      expect((await finalize(second.id)).status).toBe(200);
      expect(await stored(first)).toEqual(original);

      const payslips = await call(who, 'GET', `/payroll/employee/${who.id}`);
      expect(
        payslips.data.map((p: any) => [p.batch.version, p.isReplaced, Number(p.netPayable)]),
      ).toEqual([
        [2, false, 23500],
        [1, true, 24000],
      ]);
      expect((await call(hr, 'GET', `/payroll/${second.id}`)).data.changedEmployees).toEqual([]);
    });

    it('need something to correct, and an old draft cannot slip in', async () => {
      const who = await worker(['2026-11-03']);
      const old = await draft();
      const first = await finalized(otherHr);
      expect((await finalize(old.id)).error?.code).toBe('PAYROLL_PERIOD_FINALIZED');

      const same = await draft(admin);
      expect(same.problems.map((p: any) => p.code)).toEqual(['PAYROLL_NOTHING_CORRECTED']);
      expect((await finalize(same.id)).error?.code).toBe('PAYROLL_NOTHING_CORRECTED');

      await server.attended(who, '2026-11-03');
      const second = await draft(admin);
      const third = await draft(admin);
      const replies = await Promise.all([finalize(second.id), finalize(third.id)]);
      expect(replies.map((r) => r.status)).toEqual([409, 200]);
      expect(await prisma.payrollBatch.count({ where: { correctsBatchId: first, status: 'FINALIZED' } })).toBe(1);
    });
  });

  describe('English names', () => {
    const originals = /[\u0900-\u097F]/;
    const enter = (who: Person, englishName: string | null, by = hr) =>
      call(by, 'PATCH', `/employees/${who.id}`, { englishName });

    it('are needed before finalizing; the original name and the amounts stay', async () => {
      const hindi = await worker(['2026-11-03'], { name: 'राहुल शर्मा' });
      const roman = await worker([], { name: 'Priya Singh' });
      await server.person(Role.EMPLOYEE, { name: 'अमित कुमार', employeeCode: 'NO-SALARY' });

      const first = await draft();
      expect(rowOf(first, hindi)).toMatchObject({
        employee: { name: 'English name missing' },
        payslipKey: null,
      });
      expect(rowOf(first, roman)).toMatchObject({ employee: { name: 'Priya Singh' }, notes: [] });
      expect(first.excludedEmployees.map((e: any) => e.name)).toContain('English name missing');
      expect(JSON.stringify(first)).not.toMatch(originals);
      expect(first.problems.map((p: any) => p.code)).toEqual(['PAYROLL_ENGLISH_NAME_MISSING']);
      expect((await finalize(first.id)).error?.code).toBe('PAYROLL_ENGLISH_NAME_MISSING');

      expect(await enter(hindi, '  Rahul   Sharma ')).toMatchObject({
        status: 200,
        data: { name: 'राहुल शर्मा', englishName: 'Rahul Sharma', finalizedPayrollMonths: [] },
      });
      expect((await finalize(first.id)).error?.code).toBe('PAYROLL_NAME_CHANGED');

      const second = await draft();
      expect(rowOf(second, hindi).employee.name).toBe('Rahul Sharma');
      expect(netOf(second, hindi)).toBe(23000);
      expect(netOf(second, hindi)).toBe(netOf(first, hindi));
      expect((await finalize(second.id)).status).toBe(200);
      expect(await prisma.user.findUnique({ where: { id: hindi.id } })).toMatchObject({
        name: 'राहुल शर्मा',
      });
      const logs = await prisma.auditLog.findMany({ where: { module: 'PAYROLL' } });
      expect(JSON.stringify(logs)).not.toMatch(originals);
    });

    it('can be corrected after finalizing with a correction; the first payroll keeps its name', async () => {
      const who = await worker([], { name: 'प्रिया सिंह', englishName: 'Prya Singh' });
      const first = await finalized();
      const before = await stored(first);
      expect((await enter(who, 'Priya Singh')).status).toBe(200);

      const correction = await draft(admin);
      expect(correction.problems).toEqual([]);
      expect((await finalize(correction.id)).status).toBe(200);
      expect(rowOf(correction, who).employee.name).toBe('Priya Singh');
      const old = (await call(hr, 'GET', `/payroll/${first}`)).data;
      expect(rowOf(old, who).employee.name).toBe('Prya Singh');
      expect(await stored(first)).toEqual(before);
    });

    it('are entered by HR and admins in English letters only, and the change is logged', async () => {
      const who = await server.person(Role.EMPLOYEE, { name: 'राहुल शर्मा' });
      for (const wrong of ['राहुल', '????', 'Rahul शर्मा', 'x'.repeat(101)]) {
        expect((await enter(who, wrong)).status).toBe(400);
      }
      expect((await enter(who, 'Rahul Sharma', who)).status).toBe(403);
      const supervisor = await server.person(Role.SUPERVISOR);
      expect((await enter(who, 'Rahul Sharma', supervisor)).status).toBe(403);
      expect((await call(hr, 'PATCH', `/employees/${who.id}`, { name: 'Other' })).status).toBe(403);

      expect((await enter(who, 'Rahul Sharma', admin)).status).toBe(200);
      expect((await call(hr, 'GET', '/employees?search=rahul')).data.items).toMatchObject([
        { id: who.id, name: 'राहुल शर्मा', englishName: 'Rahul Sharma' },
      ]);
      expect((await enter(who, '')).data.englishName).toBeNull();
      const logs = await prisma.auditLog.findMany({
        where: { targetId: who.id, action: 'USER_UPDATED' },
        orderBy: { id: 'asc' },
      });
      expect(logs.map((l) => (l.meta as any).englishName)).toEqual([
        { from: null, to: 'Rahul Sharma' },
        { from: 'Rahul Sharma', to: null },
      ]);

      const created = await call(admin, 'POST', '/employees', {
        name: 'अमित कुमार',
        englishName: 'Amit Kumar',
        phone: '+918000000001',
        password: ulid(),
        role: 'EMPLOYEE',
      });
      expect(created).toMatchObject({
        status: 201,
        data: { name: 'अमित कुमार', englishName: 'Amit Kumar' },
      });
    });
  });

  describe('changes around finalizing', () => {
    it('waits for a leave or salary change that is being saved, and then notices it', async () => {
      const who = await worker(['2026-11-03']);
      const batch = await draft();
      let isDone = false;
      let request: Promise<unknown> | undefined;
      await prisma.$transaction(async (tx) => {
        // The way approving a leave starts.
        await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${who.id} FOR UPDATE`;
        request = finalize(batch.id).then((reply) => {
          isDone = true;
          return reply;
        });
        await new Promise((resolve) => setTimeout(resolve, 700));
        expect(isDone).toBe(false);
        await tx.leave.create({
          data: {
            id: ulid(),
            employeeId: who.id,
            type: 'CASUAL',
            startDate: day('2026-11-03'),
            endDate: day('2026-11-03'),
            status: 'APPROVED',
          },
        });
      });
      expect(await request).toMatchObject({
        status: 409,
        error: { code: 'PAYROLL_DRAFT_OUTDATED' },
      });
    });

    it('keeps the weekly offs of a finalized month, but not a missing holiday', async () => {
      const who = await worker(['2026-11-03']);
      const first = await finalized();
      const weeklyOffs = ['SAT', 'SUN'];
      const changed = await call(admin, 'PATCH', '/holidays/config', { stateCode: 'IN', weeklyOffs });
      expect(changed.status).toBe(200);
      expect((await call(hr, 'GET', `/payroll/${first}`)).data.changedEmployees).toEqual([]);

      await prisma.companyHoliday.create({
        data: { id: ulid(), name: 'Flood', date: day('2026-11-03'), createdBy: hr.id },
      });
      const correction = await draft(admin);
      expect(rowOf(correction, who)).toMatchObject({ workingDays: 23, absentDays: 0 });
      expect(netOf(correction, who)).toBe(24000);
    });

    it('names the finalized months when employment dates change', async () => {
      const who = await worker();
      await finalized();
      const change = async (dates: object) =>
        (await call(hr, 'PATCH', `/employees/${who.id}`, dates)).data.finalizedPayrollMonths;
      expect(await change({ exitDate: '2026-11-30' })).toEqual([]);
      expect(await change({ exitDate: '2026-11-14' })).toEqual(['2026-11']);
      expect(await change({ exitDate: null })).toEqual(['2026-11']);
      expect(await change({ dateOfJoining: '2026-11-01' })).toEqual([]);
      expect(await change({ dateOfJoining: '2026-11-10' })).toEqual(['2026-11']);
      expect(await change({ dateOfJoining: '2026-11-10' })).toEqual([]);
    });
  });

  describe('salary entries', () => {
    const add = (who: Person, body: object) => call(admin, 'POST', `/employees/${who.id}/salary`, body);
    const entry = (monthlySalary: number, effectiveFrom = '2026-11-01', extra = {}) => ({
      salaryType: 'MONTHLY_FIXED',
      monthlySalary,
      effectiveFrom,
      ...extra,
    });

    it('allow one per date; replacing one keeps the old one as history', async () => {
      const who = await server.person();
      await server.attendedNovember(who);
      expect((await add(who, entry(20000))).status).toBe(201);
      expect(await add(who, entry(24000))).toMatchObject({
        status: 409,
        error: {
          code: 'SALARY_DATE_TAKEN',
          message: 'There is already a salary entry from 2026-11-01',
        },
      });
      expect((await add(who, entry(24000, '2026-11-01', { replaceExisting: true }))).status).toBe(201);

      const all = await prisma.salaryConfig.findMany({
        where: { employeeId: who.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(all.map((c) => [Number(c.monthlySalary), c.replacedAt !== null])).toEqual([
        [20000, true],
        [24000, false],
      ]);
      expect(netOf(await draft(), who)).toBe(24000);
      const details = await call(hr, 'GET', `/employees/${who.id}`);
      expect(details.data.salaryConfigs).toHaveLength(1);
    });

    it('let one of several through at the same moment', async () => {
      const who = await server.person();
      const replies = await Promise.all([1, 2, 3, 4].map((n) => add(who, entry(n * 1000))));
      expect(replies.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
      expect(await prisma.salaryConfig.count({ where: { employeeId: who.id } })).toBe(1);
    });

    it('refuse a missing amount, a wrong date and an unknown person', async () => {
      const who = await server.person();
      for (const wrong of [
        entry(0),
        entry(-5),
        { salaryType: 'DAILY_WAGE', monthlySalary: 5000, effectiveFrom: '2026-11-01' },
        entry(20000, '2026-02-30'),
        entry(20000, '01-11-2026'),
      ]) {
        expect((await add(who, wrong)).status).toBe(400);
      }
      expect((await add({ ...who, id: 'nobody' }, entry(20000))).status).toBe(404);
      expect(await prisma.salaryConfig.count()).toBe(0);
    });

    it('name the finalized months that they change', async () => {
      const who = await worker();
      await finalized();
      const from = async (date: string) =>
        (await add(who, entry(30000, date))).data.finalizedPayrollMonths;
      expect(await from('2026-12-01')).toEqual([]);
      expect(await from('2026-11-16')).toEqual(['2026-11']);
      // Up to the next entry only.
      expect(await from('2026-02-01')).toEqual(['2026-11']);
      expect(await from('2026-01-15')).toEqual([]);
    });
  });

  it('is only for HR and admins; employees see their own payslips', async () => {
    const who = await worker();
    const other = await worker();
    const supervisor = await salaried(Role.SUPERVISOR);
    const id = await finalized();

    for (const person of [who, supervisor]) {
      expect((await generate(person)).status).toBe(403);
      expect((await finalize(id, person)).status).toBe(403);
      expect((await call(person, 'GET', '/payroll')).status).toBe(403);
      expect((await call(person, 'GET', `/payroll/${id}`)).status).toBe(403);
      expect((await call(person, 'GET', `/payroll/employee/${other.id}`)).status).toBe(403);
      expect((await call(person, 'GET', `/payroll/${id}/payslip/${other.id}`)).status).toBe(403);
    }
    const own = await call(who, 'GET', `/payroll/employee/${who.id}`);
    expect(own.data).toHaveLength(1);
    expect(own.data[0].notes).toBeUndefined();
    // A supervisor is paid too and sees their own payslip, nobody else's (checked above).
    const ownSupervisor = await call(supervisor, 'GET', `/payroll/employee/${supervisor.id}`);
    expect(ownSupervisor.status).toBe(200);
    expect(ownSupervisor.data).toHaveLength(1);
    expect((await call(supervisor, 'GET', `/payroll/${id}/payslip/${supervisor.id}`)).status).toBe(200);
  });

  it('keeps salaries out of the audit log', async () => {
    const who = await worker();
    await call(admin, 'POST', `/employees/${who.id}/salary`, {
      salaryType: 'MONTHLY_FIXED',
      monthlySalary: 31234,
      effectiveFrom: '2026-11-01',
    });
    await finalized();
    const logs = JSON.stringify(await prisma.auditLog.findMany());
    expect(logs).toContain('PAYROLL_FINALIZED');
    expect(logs).not.toMatch(/31234|24000|netPayable|monthlySalary/);
  });
});
