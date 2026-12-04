import { cleanup, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { MonthGrid } from '../../src/log/MonthGrid';
import { SYMPTOMS, type DayRecord, type FlowLevel } from '../../src/log/dayRecordTypes';

const FLOW_LABELS: Record<FlowLevel, string> = {
  none: 'No flow',
  light: 'Light flow',
  medium: 'Medium flow',
  heavy: 'Heavy flow',
};

const today = new Date(2024, 5, 30);

const recordArb: fc.Arbitrary<DayRecord> = fc.record({
  dateKey: fc.integer({ min: 1, max: 30 }).map((d) => `2024-06-${String(d).padStart(2, '0')}`),
  flowLevel: fc.constantFrom<FlowLevel>('none', 'light', 'medium', 'heavy'),
  moodRating: fc.constantFrom<1 | 2 | 3 | 4 | 5>(1, 2, 3, 4, 5),
  symptoms: fc.subarray([...SYMPTOMS]),
});

afterEach(cleanup);

describe('Property 11: day markers state their flow, mood, and symptoms as text', () => {
  /** **Validates: Requirements 7.8, 7.9, 11.5** */
  it('marker text and cell label contain flow, mood and every symptom name', () => {
    fc.assert(
      fc.property(recordArb, (record) => {
        const { container, unmount } = render(
          <MonthGrid records={[record]} today={today} onSelectDate={() => {}} />,
        );
        try {
          const marker = screen.getByTestId('day-marker');
          const visible = marker.textContent ?? '';
          const cell = container.querySelector(`[data-date-key="${record.dateKey}"]`);
          const label = cell?.getAttribute('aria-label') ?? '';

          for (const text of [visible, label]) {
            expect(text).toContain(FLOW_LABELS[record.flowLevel]);
            expect(text).toContain(`mood ${record.moodRating}`);
            for (const symptom of record.symptoms) expect(text).toContain(symptom);
          }
          if (record.symptoms.length === 0) {
            for (const symptom of SYMPTOMS) expect(visible).not.toContain(symptom);
          }
        } finally {
          unmount();
        }
      }),
      { numRuns: 100 },
    );
  });
});
