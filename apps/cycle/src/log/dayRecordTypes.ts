export type FlowLevel = 'none' | 'light' | 'medium' | 'heavy';
export type MoodRating = 1 | 2 | 3 | 4 | 5;
export const SYMPTOMS = ['cramps', 'headache', 'bloating', 'fatigue', 'acne', 'tender'] as const;
export type Symptom = (typeof SYMPTOMS)[number];
/** Local calendar date as YYYY-MM-DD. */
export type DateKey = string;

/** Content of a Day_Record. Encrypted inside the record; never used as the Record_Id. */
export interface DayRecord {
  dateKey: DateKey;
  flowLevel: FlowLevel;
  moodRating: MoodRating;
  /** Unique values, order not significant, may be empty. */
  symptoms: readonly Symptom[];
}

/** A Day_Record as returned by vault.list(): content plus the vault-assigned random Record_Id. */
export type StoredDayRecord = DayRecord & { id: string };

const DATE_KEY_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** True when the value is shaped YYYY-MM-DD and names a real calendar date. */
export function isDateKey(value: string): boolean {
  const match = DATE_KEY_SHAPE.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return false;
  return day >= 1 && day <= daysInMonth(year, month);
}

/** Formats the date's local year, month and day. Does not convert to UTC. */
export function toDateKey(date: Date): DateKey {
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid date');
  }
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
