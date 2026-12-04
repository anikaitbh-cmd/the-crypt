import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { VaultHandle } from '@crypt/core';
import { EntryForm } from '../../src/log/EntryForm';

function localInputValue(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function makeVault(put: () => Promise<string>): VaultHandle {
  return { list: async () => [], put } as unknown as VaultHandle;
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

function submit() {
  return act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  });
}

describe('EntryForm', () => {
  beforeEach(() => {
    // Node 25 defines its own global localStorage; replace it with an in-memory one
    // (same workaround as setupScreen.test.tsx) in case any code path touches it.
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, String(value)),
      removeItem: (key: string) => void data.delete(key),
      clear: () => data.clear(),
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2024-03-05T10:20:30'));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // **Validates: Requirements 4.2**
  it('defaults the timestamp to the current date and time', () => {
    render(<EntryForm vault={makeVault(async () => 'id-1')} />);
    expect(field('Date and time').value).toBe(localInputValue(new Date()));
    expect(field('Date and time').value).toBe('2024-03-05T10:20');
  });

  // **Validates: Requirements 4.9**
  it('clears the fields and resets the timestamp to now after a successful save', async () => {
    const put = vi.fn(async () => 'id-1');
    const onSaved = vi.fn();
    render(<EntryForm vault={makeVault(put)} onSaved={onSaved} />);

    fireEvent.change(field('Date and time'), { target: { value: '2020-01-01T00:00' } });
    fireEvent.change(field('Description'), { target: { value: 'Something happened' } });
    fireEvent.change(field('Location (optional)'), { target: { value: 'Kitchen' } });
    vi.setSystemTime(new Date('2024-03-05T11:45:00'));
    await submit();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));

    expect(put).toHaveBeenCalledTimes(1);
    expect(field('Description').value).toBe('');
    expect(field('Location (optional)').value).toBe('');
    expect(field('Date and time').value).toBe('2024-03-05T11:45');
  });

  // **Validates: Requirements 4.10**
  it('keeps the entered values and shows an error when put fails', async () => {
    const put = vi.fn(() => Promise.reject(new Error('disk full')));
    const onSaved = vi.fn();
    render(<EntryForm vault={makeVault(put)} onSaved={onSaved} />);

    fireEvent.change(field('Date and time'), { target: { value: '2020-01-01T00:00' } });
    fireEvent.change(field('Description'), { target: { value: 'Something happened' } });
    fireEvent.change(field('Location (optional)'), { target: { value: 'Kitchen' } });
    await submit();
    await waitFor(() => expect(screen.getByRole('alert').textContent).not.toBe(''));

    expect(put).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(field('Date and time').value).toBe('2020-01-01T00:00');
    expect(field('Description').value).toBe('Something happened');
    expect(field('Location (optional)').value).toBe('Kitchen');
    expect(screen.getByRole('alert').textContent).toBe('Error: The entry was not saved');
  });

  // **Validates: Requirements 4.4**
  it('shows the description error and does not save a blank description', async () => {
    const put = vi.fn(async () => 'id-1');
    render(<EntryForm vault={makeVault(put)} />);

    fireEvent.change(field('Description'), { target: { value: '   ' } });
    await submit();

    expect(put).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Error: description is required');
  });

  // **Validates: Requirements 4.5**
  it('shows the timestamp error and does not save an empty timestamp', async () => {
    const put = vi.fn(async () => 'id-1');
    render(<EntryForm vault={makeVault(put)} />);

    fireEvent.change(field('Date and time'), { target: { value: '' } });
    fireEvent.change(field('Description'), { target: { value: 'Something happened' } });
    await submit();

    expect(put).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Error: timestamp is invalid');
  });
});
