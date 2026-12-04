/**
 * Property 3: Flow level round-trips through its stored form.
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count so each vault unlocks quickly.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { openVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { loadDayRecord, saveDayRecord } from '../../src/log/dayRecordStore';
import type { FlowLevel, MoodRating } from '../../src/log/dayRecordTypes';
import { SYMPTOMS, toDateKey } from '../../src/log/dayRecordTypes';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 100;
let counter = 0;

async function withVault<T>(run: (vault: VaultHandle) => Promise<T>): Promise<T> {
  counter += 1;
  const vault = openVault(`flow-round-trip-${counter}`, { iterations: 1_000 });
  try {
    await vault.unlock(PASSPHRASE);
    return await run(vault);
  } finally {
    await vault.exorcise().catch(() => undefined);
  }
}

const flowLevelArb: fc.Arbitrary<FlowLevel> = fc.constantFrom<FlowLevel>('none', 'light', 'medium', 'heavy');
const moodArb: fc.Arbitrary<MoodRating> = fc.constantFrom<MoodRating>(1, 2, 3, 4, 5);
const symptomsArb = fc.uniqueArray(fc.constantFrom(...SYMPTOMS));
const dateKeyArb = fc
  .date({ min: new Date(2000, 0, 1), max: new Date(2100, 0, 1), noInvalidDate: true })
  .map(toDateKey);

describe('flow level round-trip', () => {
  /** **Validates: Requirements 13.4** */
  it('Property 3: a saved flow level loads back unchanged', async () => {
    await fc.assert(
      fc.asyncProperty(dateKeyArb, flowLevelArb, moodArb, symptomsArb, async (dateKey, flowLevel, moodRating, symptoms) => {
        await withVault(async (vault) => {
          await saveDayRecord(vault, { dateKey, flowLevel, moodRating, symptoms });
          const loaded = await loadDayRecord(vault, dateKey);
          expect(loaded?.flowLevel).toBe(flowLevel);
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
