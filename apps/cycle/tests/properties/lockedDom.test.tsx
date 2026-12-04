/**
 * Property test for the locked DOM (src/App.tsx).
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count: the mock below wraps openVault so
 * the App's own vault handles derive keys quickly. No source file is changed.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import type { VaultHandle } from '@crypt/core';

// Every handle opened during a case, so cleanup can release all their connections.
const openedHandles: VaultHandle[] = [];

vi.mock('@crypt/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@crypt/core')>();
  return {
    ...original,
    openVault: (name: string, options?: { iterations?: number }) => {
      const handle = original.openVault(name, { ...options, iterations: 1_000 });
      openedHandles.push(handle);
      return handle;
    },
  };
});

import { openVault } from '@crypt/core';
import { App } from '../../src/App';
import { saveDayRecord } from '../../src/log/dayRecordStore';
import { SYMPTOMS } from '../../src/log/dayRecordTypes';
import type { DayRecord, FlowLevel, MoodRating } from '../../src/log/dayRecordTypes';
import { VAULT_DB_NAME } from '../../src/vaultName';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 12;
const DATE_POOL = ['2024-02-28', '2024-02-29', '2024-03-01', '2025-12-31'];
const FLOW_PHRASES = ['no flow', 'light flow', 'medium flow', 'heavy flow'];
const TEMPERATURE_NAME = /current temperature/i;

type Scenario = 'cold-open' | 'after-quick-exit' | 'wrong-passphrase';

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

const recordsArb = fc.array(dayRecordArb, { minLength: 1, maxLength: 5 });
const scenarioArb = fc.constantFrom<Scenario>('cold-open', 'after-quick-exit', 'wrong-passphrase');
const wrongPassphraseArb = fc.string({ maxLength: 30 }).filter((text) => text !== PASSPHRASE);

/**
 * Terms from the stored records (and the real app's own labels) found anywhere in the
 * document markup, attribute values included. Empty when nothing leaks.
 */
function leakedTerms(records: readonly DayRecord[]): string[] {
  const html = document.body.innerHTML.toLowerCase();
  const forbidden = new Set<string>([
    'erase everything',
    'daily log',
    'mood',
    ...FLOW_PHRASES,
    ...SYMPTOMS,
    ...records.map((record) => record.dateKey),
  ]);
  return [...forbidden].filter((term) => html.includes(term));
}

async function seedVault(records: readonly DayRecord[]): Promise<void> {
  const vault = openVault(VAULT_DB_NAME);
  await vault.unlock(PASSPHRASE);
  for (const record of records) await saveDayRecord(vault, record);
  vault.lock();
}

async function searchFor(entered: string): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: TEMPERATURE_NAME }), { key: 'Enter' });
  const input = await screen.findByLabelText('Search for a location', {}, { timeout: 3000 });
  fireEvent.change(input, { target: { value: entered } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
}

/** Exorcise every handle at once: each closes its own connection, so no delete is blocked. */
async function wipeAll(): Promise<void> {
  const handles = openedHandles.splice(0);
  await Promise.all(handles.map((handle) => handle.exorcise().catch(() => undefined)));
}

async function runCase(
  records: readonly DayRecord[],
  scenario: Scenario,
  wrongPassphrase: string,
): Promise<void> {
  await seedVault(records);
  try {
    render(<App />);
    await screen.findByRole('button', { name: TEMPERATURE_NAME });
    expect(leakedTerms(records)).toEqual([]);

    if (scenario === 'wrong-passphrase') {
      await searchFor(wrongPassphrase);
      await screen.findByText('No results');
      expect(leakedTerms(records)).toEqual([]);
    } else if (scenario === 'after-quick-exit') {
      await searchFor(PASSPHRASE);
      // The real app must actually have been shown, or the check below proves nothing.
      await screen.findByRole('button', { name: 'Erase everything' }, { timeout: 3000 });
      expect(leakedTerms(records)).not.toEqual([]);
      fireEvent.keyDown(window, { key: 'Escape' });
      await screen.findByRole('button', { name: TEMPERATURE_NAME });
      await waitFor(() => expect(leakedTerms(records)).toEqual([]));
    }
  } finally {
    cleanup();
    await wipeAll();
  }
}

describe('Locked DOM properties', () => {
  /** **Validates: Requirements 4.6** */
  it('Property 16: a locked vault exposes no day-record content in the DOM', async () => {
    await fc.assert(
      fc.asyncProperty(recordsArb, scenarioArb, wrongPassphraseArb, async (records, scenario, wrong) => {
        await runCase(records, scenario, wrong);
      }),
      { numRuns: NUM_RUNS },
    );
  }, 60_000);
});
