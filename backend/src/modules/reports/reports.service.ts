import { BadRequestException, Injectable } from '@nestjs/common';
import { AttendanceStatus, LeaveStatus, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

function getIstDateString(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async getSupervisorSummary(supervisorId: string, dateStr?: string) {
    const targetDateStr = dateStr ?? getIstDateString(new Date());
    const date = new Date(`${targetDateStr}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid date format. Expected YYYY-MM-DD');
    }

    const teamMembers = await this.prisma.supervisorTeam.findMany({
      where: {
        supervisorId,
        removedAt: null,
        employee: { isActive: true, deletedAt: null, role: Role.EMPLOYEE },
      },
      select: { employeeId: true },
    });

    const employeeIds = teamMembers.map((m) => m.employeeId);
    const totalAssignedEmployees = employeeIds.length;

    if (totalAssignedEmployees === 0) {
      return {
        date: targetDateStr,
        totalAssignedEmployees: 0,
        presentToday: 0,
        halfDayToday: 0,
        absentToday: 0,
        onLeaveToday: 0,
        notCheckedIn: 0,
        checkedOut: 0,
        pendingFieldVisits: 0,
      };
    }

    const [attendances, onLeaveToday, pendingFieldVisits] = await Promise.all([
      this.prisma.attendance.findMany({
        where: { employeeId: { in: employeeIds }, date, deletedAt: null },
        select: { status: true, checkOutAt: true },
      }),
      this.prisma.leave.count({
        where: {
          employeeId: { in: employeeIds },
          status: LeaveStatus.APPROVED,
          deletedAt: null,
          startDate: { lte: date },
          endDate: { gte: date },
        },
      }),
      this.prisma.fieldVisit.count({
        where: {
          employeeId: { in: employeeIds },
          deletedAt: null,
          status: { in: ['ASSIGNED', 'IN_PROGRESS'] },
        },
      }),
    ]);

    const presentToday = attendances.filter(
      (a) => a.status === AttendanceStatus.PRESENT || a.status === AttendanceStatus.LATE,
    ).length;
    const halfDayToday = attendances.filter(
      (a) => a.status === AttendanceStatus.HALF_DAY,
    ).length;
    const absentToday = attendances.filter(
      (a) => a.status === AttendanceStatus.ABSENT,
    ).length;
    const checkedOut = attendances.filter((a) => a.checkOutAt !== null).length;
    const notCheckedIn = Math.max(0, totalAssignedEmployees - attendances.length - onLeaveToday);

    return {
      date: targetDateStr,
      totalAssignedEmployees,
      presentToday,
      halfDayToday,
      absentToday,
      onLeaveToday,
      notCheckedIn,
      checkedOut,
      pendingFieldVisits,
    };
  }

  async getDailySummary(dateStr?: string) {
    const targetDateStr = dateStr ?? getIstDateString(new Date());
    const date = new Date(`${targetDateStr}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid date format. Expected YYYY-MM-DD');
    }

    const [totalEmployees, attendances, pendingLeaves] = await Promise.all([
      this.prisma.user.count({
        where: { isActive: true, deletedAt: null, role: Role.EMPLOYEE },
      }),
      this.prisma.attendance.findMany({
        where: {
          date,
          deletedAt: null,
          employee: { isActive: true, deletedAt: null, role: Role.EMPLOYEE },
        },
        select: { status: true, checkOutAt: true, lateMinutes: true },
      }),
      this.prisma.leave.count({
        where: {
          status: LeaveStatus.PENDING,
          deletedAt: null,
          employee: { isActive: true, deletedAt: null, role: Role.EMPLOYEE },
        },
      }),
    ]);

    const presentToday = attendances.filter(
      (a) =>
        a.status === AttendanceStatus.PRESENT ||
        a.status === AttendanceStatus.LATE ||
        a.status === AttendanceStatus.HALF_DAY,
    ).length;
    const lateToday = attendances.filter(
      (a) => a.status === AttendanceStatus.LATE,
    ).length;
    const checkedInNow = attendances.filter((a) => a.checkOutAt === null).length;
    const checkedOutToday = attendances.filter((a) => a.checkOutAt !== null).length;

    return {
      date: targetDateStr,
      totalEmployees,
      presentToday,
      lateToday,
      absentToday: Math.max(0, totalEmployees - attendances.length),
      checkedInNow,
      checkedOutToday,
      pendingLeaves,
    };
  }

  async getDailySummaryDetails(category: string, dateStr?: string) {
    const targetDateStr = dateStr ?? getIstDateString(new Date());
    const date = new Date(`${targetDateStr}T00:00:00.000Z`);
    const employeeWhere = { isActive: true, deletedAt: null, role: Role.EMPLOYEE };

    switch (category) {
      case 'totalEmployees': {
        const items = await this.prisma.user.findMany({
          where: employeeWhere,
          orderBy: { name: 'asc' },
          select: {
            id: true,
            employeeCode: true,
            name: true,
            department: true,
            isActive: true,
          },
        });
        return { category, date: targetDateStr, items };
      }
      case 'presentToday': {
        const rows = await this.prisma.attendance.findMany({
          where: {
            date,
            deletedAt: null,
            status: { in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE] },
            employee: employeeWhere,
          },
          orderBy: { checkInAt: 'asc' },
          select: {
            id: true,
            checkInAt: true,
            status: true,
            employee: {
              select: { id: true, employeeCode: true, name: true, department: true },
            },
          },
        });
        return {
          category,
          date: targetDateStr,
          items: rows.map((r) => ({
            id: r.id,
            employeeId: r.employee.id,
            employeeCode: r.employee.employeeCode,
            name: r.employee.name,
            department: r.employee.department,
            checkInAt: r.checkInAt,
            status: r.status,
          })),
        };
      }
      case 'lateToday': {
        const rows = await this.prisma.attendance.findMany({
          where: {
            date,
            deletedAt: null,
            status: AttendanceStatus.LATE,
            employee: employeeWhere,
          },
          orderBy: { lateMinutes: 'desc' },
          select: {
            id: true,
            checkInAt: true,
            lateMinutes: true,
            status: true,
            employee: {
              select: { id: true, employeeCode: true, name: true, department: true },
            },
          },
        });
        return {
          category,
          date: targetDateStr,
          items: rows.map((r) => ({
            id: r.id,
            employeeId: r.employee.id,
            employeeCode: r.employee.employeeCode,
            name: r.employee.name,
            department: r.employee.department,
            checkInAt: r.checkInAt,
            lateMinutes: r.lateMinutes,
            status: r.status,
          })),
        };
      }
      case 'absentToday': {
        const [employees, attended] = await Promise.all([
          this.prisma.user.findMany({
            where: employeeWhere,
            orderBy: { name: 'asc' },
            select: {
              id: true,
              employeeCode: true,
              name: true,
              department: true,
            },
          }),
          this.prisma.attendance.findMany({
            where: { date, deletedAt: null, employee: employeeWhere },
            select: { employeeId: true },
          }),
        ]);
        const attendedIds = new Set(attended.map((a) => a.employeeId));
        const items = employees
          .filter((e) => !attendedIds.has(e.id))
          .map((e) => ({
            id: e.id,
            employeeCode: e.employeeCode,
            name: e.name,
            department: e.department,
            shiftName: 'Assigned Shift',
            status: 'ABSENT',
          }));
        return { category, date: targetDateStr, items };
      }
      case 'checkedInNow': {
        const rows = await this.prisma.attendance.findMany({
          where: {
            date,
            deletedAt: null,
            checkOutAt: null,
            employee: employeeWhere,
          },
          orderBy: { checkInAt: 'asc' },
          select: {
            id: true,
            checkInAt: true,
            status: true,
            employee: {
              select: { id: true, employeeCode: true, name: true, department: true },
            },
          },
        });
        return {
          category,
          date: targetDateStr,
          items: rows.map((r) => ({
            id: r.id,
            employeeId: r.employee.id,
            employeeCode: r.employee.employeeCode,
            name: r.employee.name,
            department: r.employee.department,
            checkInAt: r.checkInAt,
            status: r.status,
          })),
        };
      }
      case 'checkedOutToday': {
        const rows = await this.prisma.attendance.findMany({
          where: {
            date,
            deletedAt: null,
            checkOutAt: { not: null },
            employee: employeeWhere,
          },
          orderBy: { checkOutAt: 'desc' },
          select: {
            id: true,
            checkInAt: true,
            checkOutAt: true,
            workDurationMin: true,
            status: true,
            employee: {
              select: { id: true, employeeCode: true, name: true, department: true },
            },
          },
        });
        return {
          category,
          date: targetDateStr,
          items: rows.map((r) => ({
            id: r.id,
            employeeId: r.employee.id,
            employeeCode: r.employee.employeeCode,
            name: r.employee.name,
            department: r.employee.department,
            checkInAt: r.checkInAt,
            checkOutAt: r.checkOutAt,
            workingMinutes: r.workDurationMin,
            status: r.status,
          })),
        };
      }
      case 'pendingLeaves': {
        const rows = await this.prisma.leave.findMany({
          where: {
            status: LeaveStatus.PENDING,
            deletedAt: null,
            employee: employeeWhere,
          },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            type: true,
            startDate: true,
            endDate: true,
            reason: true,
            status: true,
            employee: {
              select: { id: true, employeeCode: true, name: true, department: true },
            },
          },
        });
        return {
          category,
          date: targetDateStr,
          items: rows.map((r) => ({
            id: r.id,
            employeeId: r.employee.id,
            employeeCode: r.employee.employeeCode,
            name: r.employee.name,
            department: r.employee.department,
            leaveType: r.type,
            startDate: r.startDate,
            endDate: r.endDate,
            totalDays: Math.max(1, Math.round((r.endDate.getTime() - r.startDate.getTime()) / 86400000) + 1),
            reason: r.reason,
            status: r.status,
          })),
        };
      }
      default:
        return { category, date: targetDateStr, items: [] };
    }
  }
}
