import { BadRequestException } from '@nestjs/common';

/** The date of a query, refused with a clear message instead of a server error. */
export function parseDateOnly(value: string, name = 'date'): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException(`${name} must be a YYYY-MM-DD calendar date`);
  }
  return date;
}
