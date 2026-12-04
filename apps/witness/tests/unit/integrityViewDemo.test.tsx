import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { computeEntryHash, GENESIS_HASH } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { IntegrityView } from '../../src/integrity/IntegrityView';
import type { Entry } from '../../src/log/entryTypes';

async function buildChain(count: number): Promise<Entry[]> {
  const entries: Entry[] = [];
  let previousHash = GENESIS_HASH;
  for (let i = 1; i <= count; i += 1) {
    const content = {
      seq: i,
      timestamp: `2024-02-0${i}T10:00:00.000Z`,
      description: `incident number ${i}`,
      location: '',
    };
    const hash = await computeEntryHash(content, previousHash);
    entries.push({ id: `id-${i}`, ...content, hash });
    previousHash = hash;
  }
  return entries;
}

/** In-memory vault with only the methods IntegrityView and simulateTampering use. */
function makeVault(initial: Entry[]): VaultHandle {
  const store = new Map(initial.map((e) => [e.id, e]));
  return {
    list: async () => [...store.values()],
    put: async (entry: Entry) => void store.set(entry.id, entry),
  } as unknown as VaultHandle;
}

describe('IntegrityView demo tampering', () => {
  beforeEach(() => {
    // Node 25 defines its own global localStorage, which is unusable without a backing file.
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

  // **Validates: Requirements 7.1, 7.6**
  it('renders no simulate button without demo mode', async () => {
    render(<IntegrityView vault={makeVault(await buildChain(3))} />);
    await screen.findByText('Chain intact');
    expect(screen.queryByRole('button', { name: /simulate tampering/i })).toBeNull();
  });

  // **Validates: Requirements 7.1**
  it('renders an enabled simulate button in demo mode with 2 or more entries', async () => {
    render(<IntegrityView vault={makeVault(await buildChain(2))} demo />);
    await screen.findByText('Chain intact');
    const button = screen.getByRole('button', { name: /simulate tampering/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(screen.queryByText(/at least 2 entries are needed/i)).toBeNull();
  });

  // **Validates: Requirements 7.5**
  it.each([0, 1])('disables the button and shows a hint with %i entries', async (count) => {
    render(<IntegrityView vault={makeVault(await buildChain(count))} demo />);
    await screen.findByText('Chain intact');
    const button = screen.getByRole('button', { name: /simulate tampering/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText(/at least 2 entries are needed/i)).toBeTruthy();
  });

  // **Validates: Requirements 7.2, 7.3, 7.4**
  it('re-runs verification after tampering and reports the altered entry', async () => {
    render(<IntegrityView vault={makeVault(await buildChain(3))} demo />);
    await screen.findByText('Chain intact');
    fireEvent.click(screen.getByRole('button', { name: /simulate tampering/i }));
    expect(await screen.findByText(/first broken link/i)).toBeTruthy();
    expect(screen.getByText('incident number 1 (altered)')).toBeTruthy();
  });
});
