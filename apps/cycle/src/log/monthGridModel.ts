import { toDateKey } from './dayRecordTypes';
import type { DateKey } from './dayRecordTypes';

/** One day in a month grid. `month` arguments elsewhere in this file are 1-12. */
export interface MonthCell {
  date: Date;
  dateKey: DateKey;
  /** Weekday of the date, 0 (Sunday) to 6 (Saturday). */
  weekdayColumn: number;
  /** True when the date is after today. */
  disabled: boolean;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** Local midnight on the given date. setFullYear avoids the two-digit-year remap in the Date constructor. */
function localDate(year: number, month: number, day: number): Date {
  const date = new Date(2000, 0, 1);
  date.setFullYear(year, month - 1, day);
  return date;
}

/** Orders by local calendar parts only, so time of day and UTC offsets never matter. */
function isAfter(year: number, month: number, day: number, today: Date): boolean {
  const todayParts = [today.getFullYear(), today.getMonth() + 1, today.getDate()];
  const parts = [year, month, day];
  for (let i = 0; i < 3; i += 1) {
    if (parts[i] !== todayParts[i]) return parts[i]! > todayParts[i]!;
  }
  return false;
}

/** Builds one cell per day of the month (month is 1-12), in date order. */
export function buildMonthGrid(year: number, month: number, today: Date): MonthCell[] {
  const cells: MonthCell[] = [];
  const count = daysInMonth(year, month);
  for (let day = 1; day <= count; day += 1) {
    const date = localDate(year, month, day);
    cells.push({
      date,
      dateKey: toDateKey(date),
      weekdayColumn: date.getDay(),
      disabled: isAfter(year, month, day, today),
    });
  }
  return cells;
}

/** Returns the previous (-1) or next (1) month, rolling the year over at the ends. */
export function adjacentMonth(
  year: number,
  month: number,
  delta: 1 | -1,
): { year: number; month: number } {
  const next = month + delta;
  if (next < 1) return { year: year - 1, month: 12 };
  if (next > 12) return { year: year + 1, month: 1 };
  return { year, month: next };
}
