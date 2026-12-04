/**
 * Property 21: no stored record id ever contains a date string.
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count so each generated vault unlocks quickly.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { openVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { saveDayRecord, loadAllDayRecords } from '../../src/log/dayRecordStore';
import { SYMPTOMS } from '../../src/log/dayRecordTypes';
import type { DateKey, FlowLevel, MoodRating } from '../../src/log/dayRecordTypes';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 100;
let counter = 0;

async function withVault<T>(run: (vault: VaultHandle) => Promise<T>): Promise<T> {
  counter += 1;
  const vault = openVault(`cycle-record-id-no-date-${counter}`, { iterations: 1_000 });
  try {
    await vault.unlock(PASSPHRASE);
    return await run(vault);
  } finally {
    await vault.exorcise().catch(() => undefined);
  }
}

// A small pool so repeated dates are common and both the create and update paths run.
const DATE_POOL: DateKey[] = ['2024-01-05', '2024-02-29', '2023-12-31', '2025-07-09', '1999-11-20'];

const saveArb = fc.record({
  dateKey: fc.constantFrom(...DATE_POOL),
  flowLevel: fc.constantFrom<FlowLevel>('none', 'light', 'medium', 'heavy'),
  moodRating: fc.constantFrom<MoodRating>(1, 2, 3, 4, 5),
  symptoms: fc.uniqueArray(fc.constantFrom(...SYMPTOMS)),
});

/** Every specific encoding of a date that a record id must not contain. */
function dateEncodings(dateKey: DateKey): string[] {
  const [year, month, day] = dateKey.split('-').map(Number) as [number, number, number];
  const utcMillis = Date.UTC(year, month - 1, day);
  const localMillis = new Date(year, month - 1, day).getTime();
  const compact = dateKey.replaceAll('-', '');
  const timestamps = [utcMillis, localMillis].flatMap((ms) => [String(ms), String(Math.floor(ms / 1000))]);
  return [dateKey, compact, dateKey.replaceAll('-', '/'), ...timestamps];
}

describe('record id properties', () => {
  /** **Validates: Requirements 6.9, 13.5** */
  it('Property 21: no stored record id contains a date string', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(saveArb, { minLength: 1, maxLength: 12 }), async (saves) => {
        await withVault(async (vault) => {
          for (const save of saves) await saveDayRecord(vault, save);
          const ids = (await loadAllDayRecords(vault)).map((record) => record.id);
          expect(ids.length).toBe(new Set(saves.map((s) => s.dateKey)).size);
          const encodings = [...new Set(saves.flatMap((s) => dateEncodings(s.dateKey)))];
          for (const id of ids) {
            for (const encoding of encodings) {
              expect(id.includes(encoding)).toBe(false);
            }
          }
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
