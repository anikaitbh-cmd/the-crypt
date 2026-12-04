/**
 * Property test for the list-and-match save (src/log/dayRecordStore.ts).
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count so each generated vault unlocks quickly.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { openVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { loadAllDayRecords, saveDayRecord } from '../../src/log/dayRecordStore';
import { SYMPTOMS } from '../../src/log/dayRecordTypes';
import type { DayRecord, FlowLevel, MoodRating } from '../../src/log/dayRecordTypes';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 25;

// A small pool so repeated dates are common.
const DATE_POOL = ['2024-02-28', '2024-02-29', '2024-03-01', '2025-12-31'];

let counter = 0;

async function withVault<T>(run: (vault: VaultHandle) => Promise<T>): Promise<T> {
  counter += 1;
  const vault = openVault(`cycle-save-overwrite-${counter}`, { iterations: 1_000 });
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

const saveSequenceArb = fc.array(dayRecordArb, { minLength: 1, maxLength: 12 });

describe('day record save properties', () => {
  /** **Validates: Requirements 6.5, 6.6, 6.7, 6.8, 13.1** */
  it('Property 1: list-and-match save keeps exactly one record per date with the latest values', async () => {
    await fc.assert(
      fc.asyncProperty(saveSequenceArb, async (saves) => {
        await withVault(async (vault) => {
          const latest = new Map<string, DayRecord>();
          const idByDate = new Map<string, string>();

          for (const save of saves) {
            const isNewDate = !latest.has(save.dateKey);
            const countBefore = (await loadAllDayRecords(vault)).length;

            await saveDayRecord(vault, save);
            latest.set(save.dateKey, save);

            const listed = await loadAllDayRecords(vault);

            // New date grows the count by exactly one; existing date leaves it unchanged.
            expect(listed.length).toBe(countBefore + (isNewDate ? 1 : 0));

            // Exactly one record per distinct date seen so far, holding the latest values.
            expect(listed.length).toBe(latest.size);
            for (const [dateKey, expected] of latest) {
              const matches = listed.filter((r) => r.dateKey === dateKey);
              expect(matches).toHaveLength(1);
              expect(matches[0]!.flowLevel).toBe(expected.flowLevel);
              expect(matches[0]!.moodRating).toBe(expected.moodRating);
              expect(new Set(matches[0]!.symptoms)).toEqual(new Set(expected.symptoms));
            }

            // Record_Id is assigned once per date and never changes afterwards.
            const saved = listed.find((r) => r.dateKey === save.dateKey)!;
            const knownId = idByDate.get(save.dateKey);
            if (knownId === undefined) idByDate.set(save.dateKey, saved.id);
            else expect(saved.id).toBe(knownId);
          }
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
