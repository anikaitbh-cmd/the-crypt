/**
 * Property test for the document title across the whole App (src/App.tsx).
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count (injected by wrapping openVault)
 * so each generated vault unlocks quickly.
 */
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VaultHandle } from '@crypt/core';
import { App } from '../../src/App';
import { VAULT_DB_NAME } from '../../src/vaultName';

const opened: VaultHandle[] = [];

vi.mock('@crypt/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@crypt/core')>();
  return {
    ...actual,
    openVault: (name: string) => {
      const handle = actual.openVault(name, { iterations: 1_000 });
      opened.push(handle);
      return handle;
    },
  };
});

const DECOY_TITLE = 'Weather';
const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 6;
const REVEAL_HOLD_MS = 800;

type Action =
  | { kind: 'reveal' }
  | { kind: 'searchWrong'; text: string }
  | { kind: 'openSetup' }
  | { kind: 'completeSetup' }
  | { kind: 'unlock' }
  | { kind: 'quickExit' }
  | { kind: 'erase' }
  | { kind: 'coldOpen' };

type View = 'decoy' | 'revealed' | 'setup' | 'log';

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  fc.constant<Action>({ kind: 'reveal' }),
  fc.string({ maxLength: 20 }).map((text): Action => ({ kind: 'searchWrong', text })),
  fc.constant<Action>({ kind: 'openSetup' }),
  fc.constant<Action>({ kind: 'completeSetup' }),
  fc.constant<Action>({ kind: 'unlock' }),
  fc.constant<Action>({ kind: 'quickExit' }),
  fc.constant<Action>({ kind: 'erase' }),
  fc.constant<Action>({ kind: 'coldOpen' }),
);

beforeEach(() => {
  // Node defines its own global localStorage, which shadows jsdom's. Use an in-memory one.
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  });
  document.title = '';
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function assertTitle(): void {
  expect(document.title).toBe(DECOY_TITLE);
}

async function removeDatabase(): Promise<void> {
  for (const handle of opened.splice(0)) await handle.exorcise().catch(() => undefined);
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(VAULT_DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

async function submitSearch(text: string): Promise<void> {
  fireEvent.change(screen.getByLabelText('Search for a location'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
}

/** Runs one action against the app, keeping a small model of which view and vault state we are in. */
async function perform(
  action: Action,
  model: { view: View; vaultExists: boolean },
  rerender: () => void,
): Promise<void> {
  switch (action.kind) {
    case 'coldOpen': {
      rerender();
      model.view = 'decoy';
      await screen.findByRole('heading', { level: 1 });
      return;
    }
    case 'reveal': {
      if (model.view !== 'decoy') return;
      const temperature = screen.getByRole('button', { name: /current temperature/i });
      fireEvent.keyDown(temperature, { key: 'Enter' });
      await screen.findByLabelText('Search for a location', {}, { timeout: REVEAL_HOLD_MS * 3 });
      fireEvent.keyUp(temperature, { key: 'Enter' });
      model.view = 'revealed';
      return;
    }
    case 'searchWrong': {
      if (model.view !== 'revealed' || action.text === PASSPHRASE) return;
      await submitSearch(action.text);
      await screen.findByText('No results');
      return;
    }
    case 'openSetup': {
      if (model.view !== 'revealed' || model.vaultExists) return;
      fireEvent.click(await screen.findByRole('button', { name: 'Add a saved location' }));
      model.view = 'setup';
      await screen.findByRole('heading', { name: 'Set up' });
      return;
    }
    case 'completeSetup': {
      if (model.view !== 'setup') return;
      fireEvent.change(screen.getByLabelText(/^Passphrase \(/), { target: { value: PASSPHRASE } });
      fireEvent.change(screen.getByLabelText('Confirm passphrase'), { target: { value: PASSPHRASE } });
      fireEvent.click(screen.getByLabelText(/^I understand/));
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByRole('button', { name: /current temperature/i });
      model.view = 'decoy';
      model.vaultExists = true;
      return;
    }
    case 'unlock': {
      if (model.view !== 'revealed' || !model.vaultExists) return;
      await submitSearch(PASSPHRASE);
      await screen.findByRole('heading', { name: 'Daily log' });
      model.view = 'log';
      return;
    }
    case 'quickExit': {
      if (model.view !== 'log') return;
      fireEvent.keyDown(window, { key: 'Escape' });
      await screen.findByRole('button', { name: /current temperature/i });
      model.view = 'decoy';
      return;
    }
    case 'erase': {
      if (model.view !== 'log') return;
      fireEvent.click(screen.getByRole('button', { name: 'Erase everything' }));
      fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: PASSPHRASE } });
      const buttons = screen.getAllByRole('button', { name: 'Erase everything' });
      fireEvent.click(buttons[buttons.length - 1]!);
      await screen.findByRole('button', { name: /current temperature/i });
      model.view = 'decoy';
      model.vaultExists = false;
      return;
    }
  }
}

async function runSequence(actions: Action[]): Promise<void> {
  await removeDatabase();
  localStorage.clear();
  const model: { view: View; vaultExists: boolean } = { view: 'decoy', vaultExists: false };
  let unmount = () => {};
  const mountApp = () => {
    unmount();
    document.title = '';
    const rendered = render(<App />);
    unmount = rendered.unmount;
  };

  try {
    mountApp();
    await screen.findByRole('heading', { level: 1 });
    assertTitle(); // cold open
    for (const action of actions) {
      await perform(action, model, mountApp);
      await act(async () => {});
      assertTitle();
      if (action.kind === 'coldOpen') model.vaultExists = await vaultOnDisk();
    }
  } finally {
    unmount();
    cleanup();
    await removeDatabase();
  }
}

async function vaultOnDisk(): Promise<boolean> {
  const { hasVault } = await import('@crypt/core');
  return hasVault(VAULT_DB_NAME);
}

describe('document title property', () => {
  /** **Validates: Requirements 9.5** */
  it('Property 20: document.title is "Weather" after every action in any sequence of views', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(actionArb, { maxLength: 8 }), async (actions) => {
        await runSequence(actions);
      }),
      { numRuns: NUM_RUNS },
    );
  }, 180_000);

  it('holds on a full journey: reveal, setup, unlock, quick exit, unlock, erase, cold open', async () => {
    await runSequence([
      { kind: 'reveal' },
      { kind: 'searchWrong', text: 'x' },
      { kind: 'openSetup' },
      { kind: 'completeSetup' },
      { kind: 'reveal' },
      { kind: 'unlock' },
      { kind: 'quickExit' },
      { kind: 'reveal' },
      { kind: 'unlock' },
      { kind: 'erase' },
      { kind: 'coldOpen' },
    ]);
  }, 60_000);

  it('the static page title in index.html is also "Weather"', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const html = readFileSync(resolve(import.meta.dirname, '../../index.html'), 'utf8');
    expect(html).toMatch(/<title>\s*Weather\s*<\/title>/);
  });
});
