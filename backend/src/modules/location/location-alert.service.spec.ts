import { PrismaService } from '../../prisma/prisma.service';
import { FcmService } from '../../common/notifications/fcm.service';
import { LocationAlertService } from './location-alert.service';

const MINUTE = 60_000;

describe('LocationAlertService', () => {
  let prisma: {
    attendance: { findMany: jest.Mock; updateMany: jest.Mock };
    user: { findMany: jest.Mock };
  };
  let fcm: { sendToTokens: jest.Mock };
  let service: LocationAlertService;

  const now = new Date('2026-12-30T10:00:00.000Z');
  const shift = (supervisorTokens: (string | null)[]) => ({
    id: 'att-1',
    checkInAt: new Date('2026-12-30T04:00:00.000Z'),
    lastLocationAt: new Date('2026-12-30T08:35:00.000Z'),
    employee: {
      id: 'emp-1',
      name: 'Ravi Kumar',
      fcmToken: 'emp-token',
      memberOfTeams: supervisorTokens.map((fcmToken) => ({ supervisor: { fcmToken } })),
    },
  });

  // Nothing for 70 minutes, in a shift of at most 16 hours that is not a leave day.
  const cutoff = new Date('2026-12-30T08:50:00.000Z');
  const oldestCheckIn = new Date('2026-12-29T18:00:00.000Z');
  const isMissing = {
    deletedAt: null,
    checkOutAt: null,
    status: { in: ['PRESENT', 'LATE'] },
    locationAlertAt: null,
    deviceId: { not: 'SYSTEM' },
    checkInAt: { gte: oldestCheckIn, lte: cutoff },
    OR: [{ lastLocationAt: null }, { lastLocationAt: { lte: cutoff } }],
  };

  beforeEach(() => {
    prisma = {
      attendance: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      user: { findMany: jest.fn().mockResolvedValue([{ fcmToken: 'hr-token' }]) },
    };
    fcm = { sendToTokens: jest.fn() };
    service = new LocationAlertService(
      prisma as unknown as PrismaService,
      fcm as unknown as FcmService,
    );
  });

  afterEach(() => jest.useRealTimers());

  it('should only look for running shifts without a location for 70 minutes', async () => {
    await service.checkMissingLocations(now);

    const query = prisma.attendance.findMany.mock.calls[0][0];
    expect(query.where).toEqual({ ...isMissing, employee: { isActive: true, deletedAt: null } });
    expect(query.select.employee.select.memberOfTeams.where).toEqual({
      removedAt: null,
      supervisor: { isActive: true, deletedAt: null, role: { not: 'EMPLOYEE' } },
    });
  });

  it('should clear the alert of a shift that is open for more than 16 hours', async () => {
    await service.checkMissingLocations(now);
    expect(prisma.attendance.updateMany.mock.calls).toEqual([
      [
        {
          where: { locationAlertAt: { not: null }, checkInAt: { lt: oldestCheckIn } },
          data: { locationAlertAt: null },
        },
      ],
    ]);
  });

  it('should alert the supervisor and the employee, and not HR', async () => {
    prisma.attendance.findMany.mockResolvedValue([shift(['sup-token'])]);
    await service.checkMissingLocations(now);

    expect(prisma.attendance.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'att-1', ...isMissing },
      data: { locationAlertAt: now },
    });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(fcm.sendToTokens.mock.calls).toEqual([
      [
        ['sup-token'],
        'No Location Received',
        'Ravi Kumar: no location received since 14:05',
        { attendanceId: 'att-1' },
      ],
      [
        ['emp-token'],
        'No Location Received',
        'Open AttendTrack to resume location tracking.',
        { attendanceId: 'att-1' },
      ],
    ]);
  });

  it('should alert the other HR users when the employee has no supervisor', async () => {
    prisma.attendance.findMany.mockResolvedValue([shift([])]);
    await service.checkMissingLocations(now);

    expect(prisma.user.findMany.mock.calls[0][0].where).toMatchObject({
      role: 'HR',
      isActive: true,
      deletedAt: null,
      id: { not: 'emp-1' },
    });
    expect(fcm.sendToTokens.mock.calls[0][0]).toEqual(['hr-token']);
  });

  it('should not alert when a location arrived during the check', async () => {
    prisma.attendance.findMany.mockResolvedValue([shift(['sup-token'])]);
    prisma.attendance.updateMany.mockResolvedValue({ count: 0 });
    await service.checkMissingLocations(now);
    expect(fcm.sendToTokens).not.toHaveBeenCalled();
  });

  it('should survive a database failure', async () => {
    prisma.attendance.findMany.mockRejectedValue(new Error('down'));
    await expect(service.checkMissingLocations(now)).resolves.toBeUndefined();
  });

  it('should first check 40 minutes after the start, then every 10 minutes', async () => {
    jest.useFakeTimers();
    const check = jest.spyOn(service, 'checkMissingLocations').mockResolvedValue();
    service.onModuleInit();

    jest.advanceTimersByTime(40 * MINUTE - 1);
    expect(check).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(check).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(30 * MINUTE);
    expect(check).toHaveBeenCalledTimes(4);

    service.onModuleDestroy();
    jest.advanceTimersByTime(60 * MINUTE);
    expect(check).toHaveBeenCalledTimes(4);
  });

});
