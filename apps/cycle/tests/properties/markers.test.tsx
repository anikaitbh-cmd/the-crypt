import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, within } from '@testing-library/react';
import fc from 'fast-check';
import { MonthGrid } from '../../src/log/MonthGrid';
import { SYMPTOMS, toDateKey } from '../../src/log/dayRecordTypes';
import type { DayRecord, FlowLevel, MoodRating } from '../../src/log/dayRecordTypes';

afterEach(cleanup);

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

const flowArb = fc.constantFrom<FlowLevel>('none', 'light', 'medium', 'heavy');
const moodArb = fc.constantFrom<MoodRating>(1, 2, 3, 4, 5);
const symptomsArb = fc.uniqueArray(fc.constantFrom(...SYMPTOMS));

interface Scenario {
  year: number;
  month: number;
  today: Date;
  /** Days of the displayed month that have a record. */
  recordedDays: number[];
  /** Records for dates in the previous month: they must not mark any displayed cell. */
  otherMonthDays: number[];
  details: { flowLevel: FlowLevel; moodRating: MoodRating; symptoms: DayRecord['symptoms'] }[];
}

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .record({
    year: fc.integer({ min: 1971, max: 2099 }),
    month: fc.integer({ min: 1, max: 12 }),
    todayDay: fc.integer({ min: 1, max: 28 }),
  })
  .chain(({ year, month, todayDay }) => {
    const length = daysInMonth(year, month);
    const prevLength = month === 1 ? 31 : daysInMonth(year, month - 1);
    return fc.record({
      year: fc.constant(year),
      month: fc.constant(month),
      today: fc.constant(new Date(year, month - 1, todayDay, 12)),
      recordedDays: fc.uniqueArray(fc.integer({ min: 1, max: length })),
      otherMonthDays: fc.uniqueArray(fc.integer({ min: 1, max: prevLength })),
      details: fc.array(fc.record({ flowLevel: flowArb, moodRating: moodArb, symptoms: symptomsArb }), {
        minLength: 31,
        maxLength: 62,
      }),
    });
  });

describe('Property 9: a marker appears on a date if and only if that date has a stored record', () => {
  /**
   * **Validates: Requirements 7.4, 7.5**
   */
  it('shows a day marker on exactly the displayed dates that have a record', () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const prevYear = s.month === 1 ? s.year - 1 : s.year;
        const prevMonth = s.month === 1 ? 12 : s.month - 1;
        let next = 0;
        const make = (dateKey: string): DayRecord => ({ dateKey, ...s.details[next++ % s.details.length]! });
        const records: DayRecord[] = [
          ...s.recordedDays.map((d) => make(toDateKey(new Date(s.year, s.month - 1, d, 12)))),
          ...s.otherMonthDays.map((d) => make(toDateKey(new Date(prevYear, prevMonth - 1, d, 12)))),
        ];

        const { container, unmount } = render(
          <MonthGrid records={records} today={s.today} onSelectDate={() => {}} />,
        );
        try {
          const cells = container.querySelectorAll<HTMLElement>('[data-date-key]');
          expect(cells.length).toBe(daysInMonth(s.year, s.month));

          const recorded = new Set(s.recordedDays);
          cells.forEach((cell, index) => {
            const markers = within(cell).queryAllByTestId('day-marker');
            expect(cell.dataset.dateKey).toBe(toDateKey(new Date(s.year, s.month - 1, index + 1, 12)));
            expect(markers.length).toBe(recorded.has(index + 1) ? 1 : 0);
          });
          expect(container.querySelectorAll('[data-testid="day-marker"]').length).toBe(recorded.size);
        } finally {
          unmount();
        }
      }),
      { numRuns: 50 },
    );
  });
});
