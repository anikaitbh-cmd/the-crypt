import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { adjacentMonth } from '../../src/log/monthGridModel';

/** Independent oracle: a linear month count, where adjacent months differ by exactly 1. */
function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

const yearArb = fc.integer({ min: 1, max: 9999 });
const monthArb = fc.integer({ min: 1, max: 12 });
const deltaArb = fc.constantFrom<1 | -1>(1, -1);

describe('Property 8: month navigation moves to the correct adjacent month', () => {
  /**
   * **Validates: Requirements 7.3**
   */
  it('moves exactly one month in the chosen direction and stays within 1-12', () => {
    fc.assert(
      fc.property(yearArb, monthArb, deltaArb, (year, month, delta) => {
        const result = adjacentMonth(year, month, delta);
        expect(result.month).toBeGreaterThanOrEqual(1);
        expect(result.month).toBeLessThanOrEqual(12);
        expect(monthIndex(result.year, result.month)).toBe(monthIndex(year, month) + delta);
      }),
    );
  });

  /**
   * **Validates: Requirements 7.3**
   */
  it('rolls the year over at December and January', () => {
    expect(adjacentMonth(2024, 12, 1)).toEqual({ year: 2025, month: 1 });
    expect(adjacentMonth(2024, 1, -1)).toEqual({ year: 2023, month: 12 });
    expect(adjacentMonth(2024, 6, 1)).toEqual({ year: 2024, month: 7 });
  });

  /**
   * **Validates: Requirements 7.3**
   */
  it('next then previous returns to the starting month', () => {
    fc.assert(
      fc.property(yearArb, monthArb, (year, month) => {
        const next = adjacentMonth(year, month, 1);
        expect(adjacentMonth(next.year, next.month, -1)).toEqual({ year, month });
      }),
    );
  });
});
