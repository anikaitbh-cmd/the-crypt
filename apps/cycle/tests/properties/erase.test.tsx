/**
 * Property test for EraseControl (src/log/EraseControl.tsx).
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count so each generated vault unlocks quickly.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { hasVault, openVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { EraseControl } from '../../src/log/EraseControl';
import { loadAllDayRecords, saveDayRecord } from '../../src/log/dayRecordStore';
import { SYMPTOMS } from '../../src/log/dayRecordTypes';
import type { DayRecord, FlowLevel, MoodRating } from '../../src/log/dayRecordTypes';
import { SETUP_COMPLETE_KEY } from '../../src/vaultName';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 15;
const DATE_POOL = ['2024-02-28', '2024-02-29', '2024-03-01', '2025-12-31'];

let counter = 0;

beforeEach(() => {
  // Node defines its own global localStorage, which shadows jsdom's. Use an in-memory one.
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const dayRecordArb: fc.Arbitrary<DayRecord> = fc.record({
  dateKey: fc.constantFrom(...DATE_POOL),
  flowLevel: fc.constantFrom<FlowLevel>('none', 'light', 'medium', 'heavy'),
  moodRating: fc.constantFrom<MoodRating>(1, 2, 3, 4, 5),
  symptoms: fc.uniqueArray(fc.constantFrom(...SYMPTOMS)),
});

const recordsArb = fc.array(dayRecordArb, { maxLength: 6 });

// Either the real passphrase or any other string (empty, whitespace, near-misses included).
const enteredArb = fc.oneof(
  fc.constant(PASSPHRASE),
  fc.string({ maxLength: 40 }),
  fc.constant(PASSPHRASE + ' '),
  fc.constant(PASSPHRASE.toUpperCase()),
);

function snapshot(records: Awaited<ReturnType<typeof loadAllDayRecords>>): string {
  const sorted = [...records].sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify(sorted);
}

async function runCase(saves: DayRecord[], entered: string): Promise<void> {
  counter += 1;
  const name = `cycle-erase-${counter}`;
  const vault: VaultHandle = openVault(name, { iterations: 1_000 });
  try {
    await vault.unlock(PASSPHRASE);
    for (const record of saves) await saveDayRecord(vault, record);
    const before = snapshot(await loadAllDayRecords(vault));

    localStorage.setItem(SETUP_COMPLETE_KEY, '1');
    const exorciseSpy = vi.spyOn(vault, 'exorcise');
    const onErased = vi.fn();
    render(<EraseControl vault={vault} onErased={onErased} />);

    fireEvent.click(screen.getByRole('button', { name: 'Erase everything' }));
    fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: entered } });
    const buttons = screen.getAllByRole('button', { name: 'Erase everything' });
    fireEvent.click(buttons[buttons.length - 1]!);

    if (entered === PASSPHRASE) {
      await waitFor(() => expect(onErased).toHaveBeenCalledTimes(1));
      expect(exorciseSpy).toHaveBeenCalledTimes(1);
      expect(await hasVault(name)).toBe(false);
      expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBeNull();
    } else {
      const alert = await screen.findByText(/^Error:/);
      expect(alert.textContent ?? '').not.toBe('');
      expect(onErased).not.toHaveBeenCalled();
      expect(exorciseSpy).not.toHaveBeenCalled();
      expect(await hasVault(name)).toBe(true);
      expect(snapshot(await loadAllDayRecords(vault))).toBe(before);
      expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBe('1');
    }
  } finally {
    cleanup();
    await vault.exorcise().catch(() => undefined);
  }
}

describe('EraseControl properties', () => {
  /** **Validates: Requirements 8.4, 8.5** */
  it('Property 18: erases only with the correct passphrase; otherwise shows a text error and leaves records unchanged', async () => {
    await fc.assert(
      fc.asyncProperty(recordsArb, enteredArb, async (saves, entered) => {
        await runCase(saves, entered);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
