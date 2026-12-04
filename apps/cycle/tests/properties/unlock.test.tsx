/**
 * Property test for unlocking through the app's Search_Field flow (src/App.tsx).
 * Uses fake-indexeddb (a fresh database per case) and a reduced PBKDF2 iteration count.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
import { openVault } from '@crypt/core';
import { App } from '../../src/App';
import { VAULT_DB_NAME } from '../../src/vaultName';
import { REVEAL_HOLD_MS } from '../../src/weather/revealGesture';

const NUM_RUNS = 10;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const passphraseArb = fc.string({ minLength: 8, maxLength: 30 });

/** Create the vault on a fresh database, as setup would, then lock it. */
async function createVault(passphrase: string): Promise<void> {
  globalThis.indexedDB = new IDBFactory();
  const vault = openVault(VAULT_DB_NAME);
  await vault.unlock(passphrase);
  vault.lock();
}

/** Long-press the temperature (with a fake clock) so the Search_Field appears. */
async function revealSearchField(): Promise<void> {
  const temperature = await screen.findByRole('button', { name: /Current temperature/ });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fireEvent.pointerDown(temperature);
  act(() => {
    vi.advanceTimersByTime(REVEAL_HOLD_MS);
  });
  vi.useRealTimers();
  await screen.findByLabelText('Search for a location');
}

async function submit(text: string): Promise<void> {
  fireEvent.change(screen.getByLabelText('Search for a location'), { target: { value: text } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  });
}

describe('unlock properties', () => {
  /** **Validates: Requirements 4.1, 4.2** */
  it('Property 15: a vault unlocks with the passphrase it was created with, and only that one', async () => {
    await fc.assert(
      fc.asyncProperty(
        passphraseArb,
        fc.array(fc.string({ maxLength: 30 }), { maxLength: 2 }),
        async (passphrase, others) => {
          const wrong = [
            ...others,
            passphrase + ' ',
            passphrase.slice(0, -1),
            passphrase.toUpperCase() === passphrase ? passphrase.toLowerCase() : passphrase.toUpperCase(),
          ].filter((text) => text !== passphrase);

          await createVault(passphrase);
          render(<App />);
          await revealSearchField();

          for (const text of wrong) {
            await submit(text);
            await screen.findByText('No results');
            expect(screen.queryByRole('heading', { name: 'Daily log' })).toBeNull();
          }

          await submit(passphrase);
          await screen.findByRole('heading', { name: 'Daily log' });
          expect(screen.queryByText('No results')).toBeNull();
          expect(screen.queryByLabelText('Search for a location')).toBeNull();

          cleanup();
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
