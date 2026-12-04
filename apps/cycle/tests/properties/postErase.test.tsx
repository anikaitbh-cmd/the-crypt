/**
 * Property test for App (src/App.tsx): after "Erase everything" the app behaves as if no vault exists.
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count so each generated vault unlocks quickly.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';

// App opens the vault itself with production PBKDF2 settings, so lower the cost for tests.
vi.mock('@crypt/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@crypt/core')>();
  return {
    ...original,
    openVault: (dbName: string, options = {}) =>
      original.openVault(dbName, { ...options, iterations: 1000 }),
  };
});

import { hasVault, openVault } from '@crypt/core';
import { App } from '../../src/App';
import { loadAllDayRecords, saveDayRecord } from '../../src/log/dayRecordStore';
import { SYMPTOMS } from '../../src/log/dayRecordTypes';
import type { DayRecord, FlowLevel, MoodRating } from '../../src/log/dayRecordTypes';
import { SETUP_COMPLETE_KEY, VAULT_DB_NAME } from '../../src/vaultName';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 4;
const DATE_POOL = ['2024-02-28', '2024-02-29', '2024-03-01', '2025-12-31'];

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

const dayRecordArb: fc.Arbitrary<DayRecord> = fc.record({
  dateKey: fc.constantFrom(...DATE_POOL),
  flowLevel: fc.constantFrom<FlowLevel>('none', 'light', 'medium', 'heavy'),
  moodRating: fc.constantFrom<MoodRating>(1, 2, 3, 4, 5),
  symptoms: fc.uniqueArray(fc.constantFrom(...SYMPTOMS)),
});
const recordsArb = fc.array(dayRecordArb, { minLength: 1, maxLength: 4 });

// Any string a user could submit afterwards, including the old passphrase and near misses.
const submittedArb = fc.oneof(
  fc.string({ maxLength: 40 }),
  fc.constant(''),
  fc.constant(PASSPHRASE),
  fc.constant(PASSPHRASE + ' '),
  fc.constant(PASSPHRASE.toUpperCase()),
);

function holdTemperature(): void {
  const button = screen.getByRole('button', { name: /Current temperature/ });
  fireEvent.keyDown(button, { key: 'Enter' });
}

async function revealSearchField(): Promise<HTMLElement> {
  holdTemperature();
  return screen.findByLabelText('Search for a location', {}, { timeout: 3000 });
}

async function submitSearch(text: string): Promise<void> {
  fireEvent.change(screen.getByLabelText('Search for a location'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
}

async function runCase(records: DayRecord[], submitted: string): Promise<void> {
  // Create the vault and its records, as setup and earlier use would have.
  const seed = openVault(VAULT_DB_NAME);
  await seed.unlock(PASSPHRASE);
  for (const record of records) await saveDayRecord(seed, record);
  seed.lock();
  localStorage.setItem(SETUP_COMPLETE_KEY, '1');

  render(<App />);

  // Unlock through the decoy, then erase through the Erase_Control.
  await revealSearchField();
  await submitSearch(PASSPHRASE);
  await screen.findByRole('button', { name: 'Erase everything' });
  fireEvent.click(screen.getByRole('button', { name: 'Erase everything' }));
  fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: PASSPHRASE } });
  const eraseButtons = screen.getAllByRole('button', { name: 'Erase everything' });
  fireEvent.click(eraseButtons[eraseButtons.length - 1]!);

  // Weather is shown again and nothing of the Log remains.
  await screen.findByRole('button', { name: /Current temperature/ }, { timeout: 5000 });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Erase everything' })).toBeNull());
  expect(screen.queryByLabelText('Passphrase')).toBeNull();
  expect(document.title).toBe('Weather');

  // Storage looks as if no vault was ever created.
  expect(await hasVault(VAULT_DB_NAME)).toBe(false);
  expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBeNull();

  // A search now behaves like the no-vault case: the setup link is offered,
  // any string yields No results, and no setup flow starts.
  await revealSearchField();
  await screen.findByRole('button', { name: 'Add a saved location' });
  await submitSearch(submitted);
  await screen.findByText('No results');
  expect(screen.queryByRole('heading', { name: 'Set up' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Erase everything' })).toBeNull();
  expect(await hasVault(VAULT_DB_NAME)).toBe(false);
  expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBeNull();

  // The erased records are gone: a vault created afresh holds none.
  cleanup();
  const fresh = openVault(VAULT_DB_NAME);
  await fresh.unlock('a brand new passphrase');
  expect(await loadAllDayRecords(fresh)).toEqual([]);
  await fresh.exorcise();
}

describe('App post-erase properties', () => {
  /** **Validates: Requirements 8.6** */
  it('Property 19: after erasing, the app behaves as if no vault exists', async () => {
    await fc.assert(
      fc.asyncProperty(recordsArb, submittedArb, async (records, submitted) => {
        vi.stubGlobal('indexedDB', new IDBFactory());
        await runCase(records, submitted);
      }),
      { numRuns: NUM_RUNS },
    );
  }, 120_000);
});
