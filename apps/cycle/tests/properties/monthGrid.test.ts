import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildMonthGrid } from '../../src/log/monthGridModel';

/** Independent oracle: UTC calendar arithmetic, separate from the model's local-time code. */
function utcDaysInMonth(year: number, month: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month, 0); // day 0 of next month = last day of this month
  return date.getUTCDate();
}

function utcWeekday(year: number, month: number, day: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCDay();
}

const today = new Date(2024, 5, 15);

describe('Property 7: month grid contains exactly the days of the month, each under the correct weekday', () => {
  /**
   * **Validates: Requirements 7.2, 13.2**
   */
  it('has one cell per day, in order, each under its real weekday', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 9999 }), fc.integer({ min: 1, max: 12 }), (year, month) => {
        const cells = buildMonthGrid(year, month, today);
        expect(cells).toHaveLength(utcDaysInMonth(year, month));
        cells.forEach((cell, index) => {
          const day = index + 1;
          expect(cell.date.getFullYear()).toBe(year);
          expect(cell.date.getMonth() + 1).toBe(month);
          expect(cell.date.getDate()).toBe(day);
          expect(cell.weekdayColumn).toBe(utcWeekday(year, month, day));
        });
      }),
      { numRuns: 200 },
    );
  });

  it('gives February 29 days in leap years and 28 otherwise', () => {
    expect(buildMonthGrid(2024, 2, today)).toHaveLength(29);
    expect(buildMonthGrid(2023, 2, today)).toHaveLength(28);
    expect(buildMonthGrid(1900, 2, today)).toHaveLength(28);
    expect(buildMonthGrid(2000, 2, today)).toHaveLength(29);
  });

  it('places 1 June 2024 under Saturday', () => {
    expect(buildMonthGrid(2024, 6, today)[0]!.weekdayColumn).toBe(6);
  });
});
