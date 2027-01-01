import { AttendanceStatus } from '@prisma/client';

/** An open shift older than this is a forgotten check-out; the app uses the same limit. */
export const MAX_SHIFT_MS = 16 * 60 * 60 * 1000;

/** Approved leave is stored as an attendance record of this device. */
export const LEAVE_DEVICE_ID = 'SYSTEM';

/** A shift that is still going on. Every other status was decided by HR or by leave. */
export const OPEN_STATUSES: AttendanceStatus[] = [AttendanceStatus.PRESENT, AttendanceStatus.LATE];

const FULL_DAY_MIN = 300;

export function workedStatus(workDurationMin: number): AttendanceStatus {
  return workDurationMin >= FULL_DAY_MIN ? AttendanceStatus.PRESENT : AttendanceStatus.HALF_DAY;
}
