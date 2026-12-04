/**
 * Property 4: Form reflects stored state, or the no-record default, exactly.
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count so each generated vault unlocks quickly.
 */
import 'fake-indexeddb/auto';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { openVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { DayForm } from '../../src/log/DayForm';
import { saveDayRecord } from '../../src/log/dayRecordStore';
import { SYMPTOMS } from '../../src/log/dayRecordTypes';
import type { DayRecord, FlowLevel, MoodRating } from '../../src/log/dayRecordTypes';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 20;
const TODAY = new Date(2030, 0, 1);
const DATE_POOL = ['2024-02-28', '2024-02-29', '2024-03-01', '2025-12-31'];

let counter = 0;

afterEach(() => cleanup());

async function withVault<T>(run: (vault: VaultHandle) => Promise<T>): Promise<T> {
  counter += 1;
  const vault = openVault(`cycle-form-state-${counter}`, { iterations: 1_000 });
  try {
    await vault.unlock(PASSPHRASE);
    return await run(vault);
  } finally {
    await vault.exorcise().catch(() => undefined);
  }
}

const dayRecordArb: fc.Arbitrary<DayRecord> = fc.record({
  dateKey: fc.constantFrom(...DATE_POOL),
  flowLevel: fc.constantFrom<FlowLevel>('none', 'light', 'medium', 'heavy'),
  moodRating: fc.constantFrom<MoodRating>(1, 2, 3, 4, 5),
  symptoms: fc.uniqueArray(fc.constantFrom(...SYMPTOMS)),
});

const scenarioArb = fc.record({
  saves: fc.array(dayRecordArb, { maxLength: 6 }),
  openDate: fc.constantFrom(...DATE_POOL),
});

describe('form state properties', () => {
  /** **Validates: Requirements 6.2, 6.3, 6.10, 6.14, 6.15** */
  it('Property 4: form shows the stored values, or the no-record default, exactly', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ saves, openDate }) => {
        await withVault(async (vault) => {
          const latest = new Map<string, DayRecord>();
          for (const save of saves) {
            await saveDayRecord(vault, save);
            latest.set(save.dateKey, save);
          }
          const stored = latest.get(openDate);

          const { container, unmount } = render(
            <DayForm vault={vault} dateKey={openDate} today={TODAY} />,
          );
          try {
            const flow = container.querySelector<HTMLSelectElement>('#day-flow')!;
            const moods = Array.from(
              container.querySelectorAll<HTMLInputElement>('input[name="day-mood"]'),
            );
            const boxes = Array.from(
              container.querySelectorAll<HTMLInputElement>('input[name="day-symptoms"]'),
            );

            const expectedFlow = stored?.flowLevel ?? 'none';
            const expectedMood = stored?.moodRating ?? null;
            const expectedSymptoms = new Set(stored?.symptoms ?? []);

            // Waits for the asynchronous prefill, then checks every field.
            await waitFor(() => {
              expect(flow.value).toBe(expectedFlow);
              const checkedMoods = moods.filter((m) => m.checked).map((m) => Number(m.value));
              expect(checkedMoods).toEqual(expectedMood === null ? [] : [expectedMood]);
              expect(boxes).toHaveLength(SYMPTOMS.length);
              const checkedSymptoms = boxes.filter((b) => b.checked).map((b) => b.value);
              expect(new Set(checkedSymptoms)).toEqual(expectedSymptoms);
              expect(checkedSymptoms).toHaveLength(expectedSymptoms.size);
            });
          } finally {
            unmount();
          }
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
