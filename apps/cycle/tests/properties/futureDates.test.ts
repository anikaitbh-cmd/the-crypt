import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildMonthGrid } from '../../src/log/monthGridModel';

/** Oracle: zero-padded YYYY-MM-DD strings order the same as the dates they name. */
function key(year: number, month: number, day: number): string {
  const pad = (n: number, width: number) => String(n).padStart(width, '0');
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

const yearArb = fc.integer({ min: 1, max: 9999 });
const monthArb = fc.integer({ min: 1, max: 12 });
const todayArb = fc
  .record({
    year: fc.integer({ min: 1, max: 9999 }),
    month: monthArb,
    day: fc.integer({ min: 1, max: 28 }),
    hours: fc.integer({ min: 0, max: 23 }),
    minutes: fc.integer({ min: 0, max: 59 }),
    seconds: fc.integer({ min: 0, max: 59 }),
  })
  .map(({ year, month, day, hours, minutes, seconds }) => {
    const date = new Date(2000, 0, 1);
    date.setFullYear(year, month - 1, day);
    date.setHours(hours, minutes, seconds, 0);
    return date;
  });

describe('Property 6: future dates are disabled everywhere and cannot be written (model part)', () => {
  /**
   * **Validates: Requirements 6.11, 7.7**
   */
  it('disables a cell exactly when its date is after today, whatever the time of day', () => {
    fc.assert(
      fc.property(yearArb, monthArb, todayArb, (year, month, today) => {
        const todayKey = key(today.getFullYear(), today.getMonth() + 1, today.getDate());
        for (const cell of buildMonthGrid(year, month, today)) {
          const cellKey = key(cell.date.getFullYear(), cell.date.getMonth() + 1, cell.date.getDate());
          expect(cell.disabled).toBe(cellKey > todayKey);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('disables every cell of a month after today and no cell of a month before it', () => {
    fc.assert(
      fc.property(todayArb, fc.integer({ min: 1, max: 5000 }), (today, offset) => {
        const totalMonths = today.getFullYear() * 12 + today.getMonth();
        const later = totalMonths + offset;
        const earlier = totalMonths - offset;
        const laterCells = buildMonthGrid(Math.floor(later / 12), (later % 12) + 1, today);
        expect(laterCells.every((cell) => cell.disabled)).toBe(true);
        if (earlier >= 12) {
          const earlierCells = buildMonthGrid(Math.floor(earlier / 12), (earlier % 12) + 1, today);
          expect(earlierCells.some((cell) => cell.disabled)).toBe(false);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('keeps today enabled and disables the next day', () => {
    const today = new Date(2024, 5, 15, 23, 59, 59);
    const cells = buildMonthGrid(2024, 6, today);
    expect(cells[14]!.disabled).toBe(false);
    expect(cells[15]!.disabled).toBe(true);
  });
});
