/**
 * Property test for DayForm: saving without a mood rating never writes a record.
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count so each generated vault unlocks quickly.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { openVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { DayForm } from '../../src/log/DayForm';
import { saveDayRecord } from '../../src/log/dayRecordStore';
import { SYMPTOMS } from '../../src/log/dayRecordTypes';
import type { FlowLevel } from '../../src/log/dayRecordTypes';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 20;
const TODAY = new Date(2024, 5, 15);
const DATE_POOL = ['2024-02-28', '2024-02-29', '2024-03-01', '2024-06-15'];
const OTHER_DATE = '2023-12-31';

let counter = 0;
async function withVault<T>(run: (vault: VaultHandle) => Promise<T>): Promise<T> {
  counter += 1;
  const vault = openVault(`cycle-missing-mood-${counter}`, { iterations: 1_000 });
  try {
    await vault.unlock(PASSPHRASE);
    return await run(vault);
  } finally {
    await vault.exorcise().catch(() => undefined);
  }
}

async function snapshot(vault: VaultHandle): Promise<string> {
  const records = (await vault.list()) as unknown as Array<{ id: string }>;
  return JSON.stringify([...records].sort((a, b) => a.id.localeCompare(b.id)));
}

afterEach(cleanup);

describe('missing mood properties', () => {
  /** **Validates: Requirements 6.4** */
  it('Property 5: saving without a mood rating never writes a record', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...DATE_POOL),
        fc.constantFrom<FlowLevel>('none', 'light', 'medium', 'heavy'),
        fc.uniqueArray(fc.constantFrom(...SYMPTOMS)),
        fc.boolean(),
        async (dateKey, flow, checked, hasOtherRecord) => {
          await withVault(async (vault) => {
            if (hasOtherRecord) {
              await saveDayRecord(vault, {
                dateKey: OTHER_DATE,
                flowLevel: 'light',
                moodRating: 3,
                symptoms: [],
              });
            }
            const before = await snapshot(vault);

            render(<DayForm vault={vault} dateKey={dateKey} today={TODAY} />);
            await act(async () => {
              await Promise.resolve();
            });

            fireEvent.change(screen.getByLabelText('Flow'), { target: { value: flow } });
            for (const symptom of checked) {
              const label = symptom.charAt(0).toUpperCase() + symptom.slice(1);
              fireEvent.click(screen.getByLabelText(label));
            }
            await act(async () => {
              fireEvent.click(screen.getByRole('button', { name: 'Save' }));
            });

            const alert = screen.getByRole('alert');
            expect(alert.textContent ?? '').not.toBe('');
            expect(await snapshot(vault)).toBe(before);
            cleanup();
          });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
