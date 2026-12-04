import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';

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

const PASSCODE = '123456';

/** Create the vault on disk, as first-run setup would, then release it. */
async function createVault(): Promise<void> {
  const vault = openVault(VAULT_DB_NAME);
  await vault.unlock(PASSCODE);
}

function typeDigits(digits: string) {
  for (const digit of digits) fireEvent.click(screen.getByRole('button', { name: digit }));
}

function display(): string {
  return screen.getByLabelText('Display').textContent ?? '';
}

async function unlockFromCalculator(passcode = PASSCODE) {
  await waitFor(() => expect((screen.getByRole('button', { name: 'Equals' }) as HTMLButtonElement).disabled).toBe(false));
  typeDigits(passcode);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Equals' }));
  });
}

async function addEntry(description: string) {
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: description } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  });
  await screen.findByText(description);
}

function pressEscape() {
  fireEvent.keyDown(window, { key: 'Escape' });
}

function tapThrice() {
  for (let i = 0; i < 3; i += 1) {
    const event = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(event, 'isPrimary', { value: true });
    act(() => {
      document.body.dispatchEvent(event);
    });
  }
}

async function expectCalculatorShown() {
  await screen.findByLabelText('Display');
  expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeNull();
}

describe('App wiring', () => {
  beforeEach(() => {
    // Node 25 defines its own global localStorage, which is unusable without a backing file.
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, String(value)),
      removeItem: (key: string) => void data.delete(key),
      clear: () => data.clear(),
    });
    // A fresh database factory per test isolates stored vaults.
    globalThis.indexedDB = new IDBFactory();
    document.title = 'something else';
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // **Validates: Requirements 3.2, 3.9**
  it('shows Setup when no vault exists and the Calculator when it does', async () => {
    const first = render(<App />);
    await screen.findByLabelText('Passcode (6 or more digits)');
    expect(screen.queryByLabelText('Display')).toBeNull();
    expect(document.title).toBe('Calculator');
    first.unmount();

    await createVault();
    render(<App />);
    await screen.findByRole('button', { name: 'Equals' });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Equals' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByLabelText('Passcode (6 or more digits)')).toBeNull();
    expect(document.title).toBe('Calculator');
  });

  // Regression: setup used to leave the vault unlocked, so the first = failed.
  it('opens the Log after setup in the same session', async () => {
    render(<App />);
    fireEvent.change(await screen.findByLabelText('Passcode (6 or more digits)'), {
      target: { value: PASSCODE },
    });
    fireEvent.change(screen.getByLabelText('Confirm passcode'), { target: { value: PASSCODE } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    });
    await unlockFromCalculator();
    await screen.findByRole('navigation', { name: 'Sections' });
  });
  // **Validates: Requirements 3.2**
  it('opens the Log after the passcode and equals', async () => {
    await createVault();
    render(<App />);
    await unlockFromCalculator();
    await screen.findByRole('navigation', { name: 'Sections' });
    expect(screen.queryByLabelText('Display')).toBeNull();
  });

  // **Validates: Requirements 3.4**
  it('treats a wrong passcode as an ordinary calculation', async () => {
    await createVault();
    render(<App />);
    await unlockFromCalculator('654321');
    await waitFor(() => expect(display()).toBe('654321'));
    expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    // The display <output> has the implicit status role, so check Disguise's hint by class.
    expect(document.querySelector('.cc-hint')).toBeNull();
    expect(document.body.textContent?.toLowerCase()).not.toMatch(/error|incorrect|wrong|couldn/);
  });

  describe.each([
    ['Esc', pressEscape],
    ['triple-tap', tapThrice],
  ])('Quick Exit via %s', (_name, exit) => {
    // **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.6**
    it('returns to the Calculator, clears state, keeps stored data, and requires the passcode again', async () => {
      await createVault();
      render(<App />);
      await unlockFromCalculator();
      await screen.findByRole('navigation', { name: 'Sections' });
      await addEntry('stored incident');

      // Form draft and validation error, then the Integrity result.
      fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'unsaved draft' } });
      fireEvent.change(screen.getByLabelText('Location (optional)'), { target: { value: 'unsaved place' } });
      fireEvent.click(screen.getByRole('button', { name: 'Integrity' }));
      await screen.findByText('Chain intact');

      exit();
      await expectCalculatorShown();
      expect(screen.queryByText('Chain intact')).toBeNull();
      expect(screen.queryByText('stored incident')).toBeNull();
      expect(screen.queryByDisplayValue('unsaved draft')).toBeNull();
      expect(display()).toBe('0');

      // Equals alone does not reopen the Log.
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Equals' }));
      });
      expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeNull();

      // The passcode is required again, and the Log starts clean.
      await unlockFromCalculator();
      await screen.findByRole('navigation', { name: 'Sections' });
      await screen.findByText('stored incident');
      expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe('');
      expect((screen.getByLabelText('Location (optional)') as HTMLInputElement).value).toBe('');
      expect(screen.queryByText('unsaved draft')).toBeNull();
      expect(screen.queryByText('Chain intact')).toBeNull();
    });

    // **Validates: Requirements 8.4**
    it('clears form errors', async () => {
      await createVault();
      render(<App />);
      await unlockFromCalculator();
      await screen.findByRole('navigation', { name: 'Sections' });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
      await screen.findByText('Error: description is required');

      exit();
      await expectCalculatorShown();
      await unlockFromCalculator();
      await screen.findByRole('navigation', { name: 'Sections' });
      expect(screen.queryByText(/Error:/)).toBeNull();
    });

    // **Validates: Requirements 8.7**
    it('saves nothing when a field has focus', async () => {
      await createVault();
      render(<App />);
      await unlockFromCalculator();
      await screen.findByRole('navigation', { name: 'Sections' });
      await addEntry('kept entry');

      const field = screen.getByLabelText('Description');
      fireEvent.change(field, { target: { value: 'half typed' } });
      act(() => field.focus());
      expect(document.activeElement).toBe(field);

      exit();
      await expectCalculatorShown();
      await unlockFromCalculator();
      await screen.findByText('kept entry');
      expect(screen.queryByText('half typed')).toBeNull();
      expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe('');
    });
  });

  // **Validates: Requirements 3.5**
  it('keeps document.title as "Calculator" on every screen', async () => {
    render(<App />);
    await screen.findByLabelText('Passcode (6 or more digits)');
    expect(document.title).toBe('Calculator');
    cleanup();

    await createVault();
    render(<App />);
    await unlockFromCalculator();
    await screen.findByRole('navigation', { name: 'Sections' });
    expect(document.title).toBe('Calculator');
    fireEvent.click(screen.getByRole('button', { name: 'Integrity' }));
    await screen.findByText('Chain intact');
    expect(document.title).toBe('Calculator');
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(document.title).toBe('Calculator');
    pressEscape();
    await expectCalculatorShown();
    expect(document.title).toBe('Calculator');
  });
});
