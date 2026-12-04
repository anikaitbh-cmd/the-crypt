import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { computeEntryHash, GENESIS_HASH } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { IntegrityView } from '../../src/integrity/IntegrityView';
import type { Entry } from '../../src/log/entryTypes';

/** Build a correctly linked chain of entries. */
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

function makeVault(list: () => Promise<unknown[]>): VaultHandle {
  return { list } as unknown as VaultHandle;
}

describe('IntegrityView', () => {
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

  // **Validates: Requirements 6.4**
  it('shows "Chain intact" for an unbroken chain', async () => {
    const chain = await buildChain(3);
    render(<IntegrityView vault={makeVault(async () => chain)} />);
    expect(await screen.findByText('Chain intact')).toBeTruthy();
    expect(screen.queryByText(/first broken link/i)).toBeNull();
  });

  // **Validates: Requirements 6.4**
  it('shows "Chain intact" for an empty log', async () => {
    render(<IntegrityView vault={makeVault(async () => [])} />);
    expect(await screen.findByText('Chain intact')).toBeTruthy();
  });

  // **Validates: Requirements 6.5**
  it('shows seq, timestamp and description of the first broken link', async () => {
    const chain = await buildChain(4);
    // Alter entry 2's description without recomputing its hash.
    const tampered = chain.map((e) => (e.seq === 2 ? { ...e, description: 'edited after the fact' } : e));
    render(<IntegrityView vault={makeVault(async () => tampered)} />);

    expect(await screen.findByText(/first broken link/i)).toBeTruthy();
    expect(screen.queryByText('Chain intact')).toBeNull();
    const broken = tampered[1]!;
    expect(screen.getByText(String(broken.seq))).toBeTruthy();
    expect(screen.getByText(broken.timestamp)).toBeTruthy();
    expect(screen.getByText('edited after the fact')).toBeTruthy();
  });

  // **Validates: Requirements 6.6**
  it('reports a sequence gap as broken at the entry after the gap', async () => {
    const chain = await buildChain(3);
    const withGap = [chain[0]!, chain[2]!];
    render(<IntegrityView vault={makeVault(async () => withGap)} />);

    expect(await screen.findByText(/first broken link/i)).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByText('incident number 3')).toBeTruthy();
  });

  // **Validates: Requirements 6.8**
  it('always notes that deleting the newest entry cannot be detected by the chain alone', async () => {
    const chain = await buildChain(2);
    render(<IntegrityView vault={makeVault(async () => chain)} />);
    await screen.findByText('Chain intact');
    const note = screen.getByText(/deletion of the newest entry/i);
    expect(note.textContent).toMatch(/earlier export/i);
  });

  it('shows a failure message with a retry control when listing fails', async () => {
    render(<IntegrityView vault={makeVault(async () => Promise.reject(new Error('boom')))} />);
    expect(await screen.findByText(/could not be completed/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});
