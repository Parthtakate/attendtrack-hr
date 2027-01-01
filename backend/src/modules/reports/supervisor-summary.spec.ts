import { Role } from '@prisma/client';
import { ReportsService } from './reports.service';

describe('ReportsService - Supervisor Summary Isolation', () => {
  it('scopes supervisor summary strictly to active EMPLOYEE members of supervisorId', async () => {
    const findManyTeam = jest.fn().mockResolvedValue([
      { employeeId: 'emp-1' },
      { employeeId: 'emp-2' },
    ]);
    const findManyAttendance = jest.fn().mockResolvedValue([
      { status: 'PRESENT', checkOutAt: null },
      { status: 'HALF_DAY', checkOutAt: new Date() },
    ]);
    const countLeave = jest.fn().mockResolvedValue(0);
    const countVisits = jest.fn().mockResolvedValue(1);

    const mockPrisma = {
      supervisorTeam: { findMany: findManyTeam },
      attendance: { findMany: findManyAttendance },
      leave: { count: countLeave, findMany: jest.fn().mockResolvedValue([]) },
      fieldVisit: { count: countVisits },
    } as any;

    const service = new ReportsService(mockPrisma);
    const res = await service.getSupervisorSummary('sup-1', '2026-12-21');

    expect(findManyTeam).toHaveBeenCalledWith({
      where: {
        supervisorId: 'sup-1',
        removedAt: null,
        employee: { isActive: true, deletedAt: null, role: Role.EMPLOYEE },
      },
      select: { employeeId: true },
    });
    expect(res.totalAssignedEmployees).toBe(2);
    expect(res.presentToday).toBe(1);
    expect(res.halfDayToday).toBe(1);
    expect(res.checkedOut).toBe(1);
    expect(res.pendingFieldVisits).toBe(1);
  });
});
