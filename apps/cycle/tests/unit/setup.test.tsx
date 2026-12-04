import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { VaultHandle } from '@crypt/core';
import { SetupScreen } from '../../src/setup/SetupScreen';
import { SETUP_COMPLETE_KEY } from '../../src/vaultName';

const PASSPHRASE = 'correct horse';

/** A spy VaultHandle: records the order of unlock and lock calls. */
function makeVault(unlock: (passphrase: string) => Promise<void>) {
  const calls: string[] = [];
  const vault = {
    unlock: vi.fn(async (passphrase: string) => {
      calls.push('unlock');
      await unlock(passphrase);
    }),
    lock: vi.fn(() => {
      calls.push('lock');
    }),
  } as unknown as VaultHandle;
  return { vault, calls };
}

function fill(passphrase: string, confirmation: string) {
  fireEvent.change(screen.getByLabelText(/^Passphrase/), { target: { value: passphrase } });
  fireEvent.change(screen.getByLabelText('Confirm passphrase'), { target: { value: confirmation } });
}

function acknowledge() {
  fireEvent.click(screen.getByLabelText(/I understand/));
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
}

/** Mirrors how the app shows Setup only while the setup flag is absent. */
function Host({ vault }: { vault: VaultHandle }) {
  const [done, setDone] = useState(localStorage.getItem(SETUP_COMPLETE_KEY) !== null);
  return done ? <p>Weather</p> : <SetupScreen vault={vault} onDone={() => setDone(true)} />;
}

describe('SetupScreen', () => {
  // Node defines its own global localStorage, which shadows jsdom's; use an in-memory Storage.
  beforeEach(() => {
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

  // **Validates: Requirements 3.6**
  it('shows the one-time explanation', () => {
    const { vault } = makeVault(() => Promise.resolve());
    render(<SetupScreen vault={vault} onDone={() => {}} />);

    const text = document.body.textContent ?? '';
    expect(text).toMatch(/press and hold the temperature/);
    expect(text).toMatch(/search field/);
    expect(text).toMatch(/cannot be recovered|no recovery/i);
  });

  // **Validates: Requirements 3.7**
  it('does not create the vault until the explanation is acknowledged', async () => {
    const { vault } = makeVault(() => Promise.resolve());
    const onDone = vi.fn();
    render(<SetupScreen vault={vault} onDone={onDone} />);

    fill(PASSPHRASE, PASSPHRASE);
    await act(async () => submit());

    expect(vault.unlock).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/confirm that you have read/);

    acknowledge();
    await act(async () => submit());

    expect(vault.unlock).toHaveBeenCalledTimes(1);
    expect(vault.unlock).toHaveBeenCalledWith(PASSPHRASE);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  // **Validates: Requirements 3.8**
  it('locks the vault after creation, before setup completes', async () => {
    let resolveUnlock: () => void = () => {};
    const { vault, calls } = makeVault(
      () => new Promise<void>((resolve) => { resolveUnlock = resolve; }),
    );
    const onDone = vi.fn(() => calls.push('done'));
    render(<SetupScreen vault={vault} onDone={onDone} />);

    fill(PASSPHRASE, PASSPHRASE);
    acknowledge();
    submit();

    expect(vault.lock).not.toHaveBeenCalled();
    expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBeNull();

    await act(async () => resolveUnlock());

    expect(vault.lock).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['unlock', 'lock', 'done']);
    expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBe('1');
  });

  // **Validates: Requirements 3.8**
  it('sets no flag and does not lock or finish when creation fails', async () => {
    const { vault } = makeVault(() => Promise.reject(new Error('fail')));
    const onDone = vi.fn();
    render(<SetupScreen vault={vault} onDone={onDone} />);

    fill(PASSPHRASE, PASSPHRASE);
    acknowledge();
    await act(async () => submit());

    expect(vault.lock).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/could not be completed/);
  });

  // **Validates: Requirements 3.9**
  it('does not show the explanation again once setup is complete', async () => {
    const { vault } = makeVault(() => Promise.resolve());
    const first = render(<Host vault={vault} />);
    expect(document.body.textContent).toMatch(/press and hold the temperature/);

    fill(PASSPHRASE, PASSPHRASE);
    acknowledge();
    await act(async () => submit());

    expect(document.body.textContent).not.toMatch(/press and hold the temperature/);
    expect(screen.queryByLabelText('Confirm passphrase')).toBeNull();

    // A later session starts from the stored flag alone.
    first.unmount();
    render(<Host vault={vault} />);
    expect(document.body.textContent).not.toMatch(/press and hold the temperature/);
  });
});
