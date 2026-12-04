/**
 * Property test for date selection in Log (src/log/Log.tsx, MonthGrid inside Log).
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count so each generated vault unlocks quickly.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { openVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { Log } from '../../src/log/Log';
import { toDateKey } from '../../src/log/dayRecordTypes';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 15;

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

// Local "today" at any time of day, across leap and non-leap years.
const todayArb = fc
  .date({ min: new Date(2000, 0, 1), max: new Date(2035, 11, 31), noInvalidDate: true })
  .map((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()));

const caseArb = fc.record({
  today: todayArb,
  monthsBack: fc.integer({ min: 0, max: 3 }),
  // Index among the enabled cells of the displayed month, reduced modulo their count.
  pick: fc.nat(),
});

async function runCase(today: Date, monthsBack: number, pick: number): Promise<void> {
  counter += 1;
  const vault: VaultHandle = openVault(`cycle-date-selection-${counter}`, { iterations: 1_000 });
  try {
    await vault.unlock(PASSPHRASE);
    render(<Log vault={vault} onErased={vi.fn()} today={today} />);
    // Wait for the initial record load so later state updates do not land outside the test.
    await waitFor(() => expect(screen.getByLabelText('Date')).toBeTruthy());

    for (let i = 0; i < monthsBack; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    }

    const enabled = Array.from(
      document.querySelectorAll<HTMLButtonElement>('button.month-grid-cell'),
    ).filter((cell) => !cell.disabled);
    expect(enabled.length).toBeGreaterThan(0);
    const cell = enabled[pick % enabled.length]!;
    const dateKey = cell.dataset.dateKey!;
    expect(dateKey <= toDateKey(today)).toBe(true);

    fireEvent.click(cell);

    await waitFor(() => {
      expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe(dateKey);
    });
  } finally {
    cleanup();
    await vault.exorcise().catch(() => undefined);
  }
}

describe('date selection properties', () => {
  /** **Validates: Requirements 7.6** */
  it('Property 10: selecting a non-future date cell opens the day form for that exact date', async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async ({ today, monthsBack, pick }) => {
        await runCase(today, monthsBack, pick);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
