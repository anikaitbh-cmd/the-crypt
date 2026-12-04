/**
 * Property test for the day-record store (src/log/dayRecordStore.ts).
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count so each generated vault unlocks quickly.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { openVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { loadDayRecord, saveDayRecord } from '../../src/log/dayRecordStore';
import { toDateKey } from '../../src/log/dayRecordTypes';
import { SYMPTOMS } from '../../src/log/dayRecordTypes';
import type { DayRecord, FlowLevel, MoodRating } from '../../src/log/dayRecordTypes';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 25;

let counter = 0;

async function withVault<T>(run: (vault: VaultHandle) => Promise<T>): Promise<T> {
  counter += 1;
  const vault = openVault(`cycle-day-record-round-trip-${counter}`, { iterations: 1_000 });
  try {
    await vault.unlock(PASSPHRASE);
    return await run(vault);
  } finally {
    await vault.exorcise().catch(() => undefined);
  }
}

const dayRecordArb: fc.Arbitrary<DayRecord> = fc.record({
  dateKey: fc
    .date({ min: new Date(2000, 0, 1), max: new Date(2100, 0, 1), noInvalidDate: true })
    .map(toDateKey),
  flowLevel: fc.constantFrom<FlowLevel>('none', 'light', 'medium', 'heavy'),
  moodRating: fc.constantFrom<MoodRating>(1, 2, 3, 4, 5),
  symptoms: fc.uniqueArray(fc.constantFrom(...SYMPTOMS)),
});

describe('day record round-trip properties', () => {
  /** **Validates: Requirements 13.3** */
  it('Property 2: save then loadDayRecord preserves dateKey, flow, mood and symptoms', async () => {
    await fc.assert(
      fc.asyncProperty(dayRecordArb, async (record) => {
        await withVault(async (vault) => {
          await saveDayRecord(vault, record);
          const loaded = await loadDayRecord(vault, record.dateKey);

          expect(loaded).toBeDefined();
          expect(loaded!.dateKey).toBe(record.dateKey);
          expect(loaded!.flowLevel).toBe(record.flowLevel);
          expect(loaded!.moodRating).toBe(record.moodRating);
          // Symptoms compare as a set (empty included) with no duplicates.
          expect(new Set(loaded!.symptoms)).toEqual(new Set(record.symptoms));
          expect(loaded!.symptoms.length).toBe(new Set(loaded!.symptoms).size);
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
