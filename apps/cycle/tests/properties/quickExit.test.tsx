/**
 * Property test for Quick_Exit through the whole app (src/App.tsx).
 * Uses fake-indexeddb (a fresh database per case) and a reduced PBKDF2 iteration count.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import type { VaultHandle } from '@crypt/core';

// Every handle App opens is recorded so the test can check that Quick_Exit locked it.
const openedHandles: VaultHandle[] = [];

// App opens the vault itself with production PBKDF2 settings, so lower the cost for tests.
vi.mock('@crypt/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@crypt/core')>();
  return {
    ...original,
    openVault: (dbName: string, options = {}) => {
      const handle = original.openVault(dbName, { ...options, iterations: 1000 });
      openedHandles.push(handle);
      return handle;
    },
  };
});

import { openVault } from '@crypt/core';
import { App } from '../../src/App';
import { saveDayRecord } from '../../src/log/dayRecordStore';
import { SYMPTOMS, toDateKey } from '../../src/log/dayRecordTypes';
import type { DayRecord, FlowLevel, MoodRating } from '../../src/log/dayRecordTypes';
import { SETUP_COMPLETE_KEY, VAULT_DB_NAME } from '../../src/vaultName';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 8;

beforeEach(() => {
  // Node defines its own global localStorage, which shadows jsdom's. Use an in-memory one.
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  });
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The first of the current month: always selectable, and shown by the grid on open. */
function firstOfThisMonth(): string {
  const now = new Date();
  return toDateKey(new Date(now.getFullYear(), now.getMonth(), 1));
}

const recordArb: fc.Arbitrary<DayRecord> = fc.record({
  dateKey: fc.constant(firstOfThisMonth()),
  flowLevel: fc.constantFrom<FlowLevel>('none', 'light', 'medium', 'heavy'),
  moodRating: fc.constantFrom<MoodRating>(1, 2, 3, 4, 5),
  symptoms: fc.uniqueArray(fc.constantFrom(...SYMPTOMS)),
});

const scenarioArb = fc.record({
  records: fc.array(recordArb, { maxLength: 1 }),
  openDay: fc.boolean(),
  exit: fc.constantFrom<'escape' | 'triple-tap'>('escape', 'triple-tap'),
});

function pressEscape(): void {
  fireEvent.keyDown(document.body, { key: 'Escape' });
}

/** QuickExit reads `isPrimary`, which jsdom's pointer events may not provide. */
function tap(): void {
  const event = new Event('pointerdown', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'isPrimary', { value: true });
  document.body.dispatchEvent(event);
}

async function unlockThroughSearch(): Promise<void> {
  const temperature = screen.getByRole('button', { name: /Current temperature/ });
  fireEvent.keyDown(temperature, { key: 'Enter' });
  const field = await screen.findByLabelText('Search for a location', {}, { timeout: 3000 });
  fireEvent.change(field, { target: { value: PASSPHRASE } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('heading', { name: 'Daily log' }, { timeout: 5000 });
}

describe('quick exit properties', () => {
  /** **Validates: Requirements 5.3, 5.4** */
  it('Property 17: Quick_Exit locks the vault and clears all Log_App state from view', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ records, openDay, exit }) => {
        vi.stubGlobal('indexedDB', new IDBFactory());
        openedHandles.length = 0;

        const seed = openVault(VAULT_DB_NAME);
        await seed.unlock(PASSPHRASE);
        for (const record of records) await saveDayRecord(seed, record);
        seed.lock();
        localStorage.setItem(SETUP_COMPLETE_KEY, '1');
        openedHandles.length = 0;

        render(<App />);
        await screen.findByRole('button', { name: /Current temperature/ });
        await unlockThroughSearch();

        if (records.length > 0) await screen.findAllByTestId('day-marker');
        if (openDay) {
          const cell = document.querySelector<HTMLButtonElement>(
            `[data-date-key="${firstOfThisMonth()}"]`,
          );
          expect(cell).not.toBeNull();
          fireEvent.click(cell!);
        }
        const appHandle = openedHandles[0]!;
        expect(appHandle.state).toBe('unlocked');

        if (exit === 'escape') {
          pressEscape();
        } else {
          tap();
          tap();
          tap();
        }

        // Weather is back, with the Search_Field hidden.
        await screen.findByRole('button', { name: /Current temperature/ });
        expect(screen.queryByLabelText('Search for a location')).toBeNull();
        expect(document.title).toBe('Weather');

        // The vault is locked.
        await waitFor(() => expect(appHandle.state).toBe('locked'));

        // No Log_App content remains in the DOM.
        expect(screen.queryByRole('heading', { name: 'Daily log' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Erase everything' })).toBeNull();
        expect(screen.queryByTestId('day-marker')).toBeNull();
        expect(document.querySelector('.log-main, .month-grid, [data-date-key]')).toBeNull();

        cleanup();
      }),
      { numRuns: NUM_RUNS },
    );
  }, 120_000);
});
