import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { VaultHandle } from '@crypt/core';
import { SetupScreen, SETUP_COMPLETE_KEY } from '../../src/setup/SetupScreen';

function makeVault(unlock: (passcode: string) => Promise<void>): VaultHandle {
  return { unlock, lock: vi.fn() } as unknown as VaultHandle;
}

function fill(passcode: string, confirmation: string) {
  fireEvent.change(screen.getByLabelText('Passcode (6 or more digits)'), {
    target: { value: passcode },
  });
  fireEvent.change(screen.getByLabelText('Confirm passcode'), {
    target: { value: confirmation },
  });
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
}

describe('SetupScreen', () => {
  // Node 25 defines its own global localStorage, which shadows jsdom's and is unusable
  // without a backing file. Install a plain in-memory Storage for each test instead.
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

  // **Validates: Requirements 2.7**
  it('calls unlock and sets the flag only after unlock resolves', async () => {
    let resolveUnlock: () => void = () => {};
    const unlock = vi.fn(
      () => new Promise<void>((resolve) => { resolveUnlock = resolve; }),
    );
    const onComplete = vi.fn();
    render(<SetupScreen vault={makeVault(unlock)} onComplete={onComplete} />);

    fill('1234567', '1234567');
    submit();

    expect(unlock).toHaveBeenCalledTimes(1);
    expect(unlock).toHaveBeenCalledWith('1234567');
    expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBeNull();
    expect(onComplete).not.toHaveBeenCalled();

    await act(async () => resolveUnlock());

    expect(localStorage.getItem('calc-prefs')).toBe('1');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  // **Validates: Requirements 2.7**
  it('does not set the flag when unlock rejects', async () => {
    const unlock = vi.fn(() => Promise.reject(new Error('fail')));
    const onComplete = vi.fn();
    render(<SetupScreen vault={makeVault(unlock)} onComplete={onComplete} />);

    fill('123456', '123456');
    await act(async () => submit());

    expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBeNull();
    expect(onComplete).not.toHaveBeenCalled();
  });

  // **Validates: Requirements 2.3, 2.4**
  it.each([
    ['too short', '12345', '12345', /at least 6 digits/],
    ['non-digit', '12345a', '12345a', /only contain the digits/],
    ['mismatch', '123456', '123457', /differ/],
  ])('rejects %s input without calling unlock', async (_name, passcode, confirmation, message) => {
    const unlock = vi.fn(() => Promise.resolve());
    const onComplete = vi.fn();
    render(<SetupScreen vault={makeVault(unlock)} onComplete={onComplete} />);

    fill(passcode, confirmation);
    await act(async () => submit());

    expect(unlock).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(message);
  });

  // **Validates: Requirements 2.5**
  it('accepts a long passcode', async () => {
    const unlock = vi.fn(() => Promise.resolve());
    render(<SetupScreen vault={makeVault(unlock)} onComplete={() => {}} />);

    fill('0123456789012345678901234', '0123456789012345678901234');
    await act(async () => submit());

    expect(unlock).toHaveBeenCalledTimes(1);
  });
});
