/**
 * Property test for SearchField (src/weather/SearchField.tsx).
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count so each generated vault verifies quickly.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { hasVault, openVault } from '@crypt/core';
import { SearchField } from '../../src/weather/SearchField';

const PASSPHRASE = 'correct horse battery staple';
const NUM_RUNS = 20;

let counter = 0;

afterEach(() => {
  cleanup();
});

// Any string except the real passphrase: empty, whitespace, near-misses and random text.
const wrongTextArb = fc
  .oneof(
    fc.string({ maxLength: 40 }),
    fc.constant(''),
    fc.constant(' '),
    fc.constant(PASSPHRASE + ' '),
    fc.constant(PASSPHRASE.toUpperCase()),
    fc.constant(PASSPHRASE.slice(0, -1)),
  )
  .filter((text) => text !== PASSPHRASE);

/** Submits the text and returns the markup of the status region once No results shows. */
async function submitAndReadResult(vaultExists: boolean, text: string): Promise<string> {
  counter += 1;
  const name = `cycle-search-${counter}`;
  const vault = openVault(name, { iterations: 1_000 });
  try {
    if (vaultExists) {
      await vault.unlock(PASSPHRASE);
      vault.lock();
    }
    expect(await hasVault(name)).toBe(vaultExists);

    const onUnlocked = vi.fn();
    const onOpenSetup = vi.fn();
    const { container } = render(
      <SearchField
        vault={vault}
        onUnlocked={onUnlocked}
        onOpenSetup={onOpenSetup}
        checkHasVault={() => hasVault(name)}
      />,
    );

    fireEvent.change(screen.getByLabelText('Search for a location'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    await screen.findByText('No results');
    await waitFor(() => expect(container.querySelector('.wx-no-results')).not.toBeNull());

    expect(onUnlocked).not.toHaveBeenCalled();
    expect(onOpenSetup).not.toHaveBeenCalled();
    return container.querySelector('[role="status"]')!.outerHTML;
  } finally {
    cleanup();
    await vault.exorcise().catch(() => undefined);
  }
}

describe('SearchField properties', () => {
  /** **Validates: Requirements 2.4, 2.5, 2.6, 3.1** */
  it('Property 13: non-passphrase submissions render identical No results markup, with or without a vault', async () => {
    await fc.assert(
      fc.asyncProperty(wrongTextArb, async (text) => {
        const withVault = await submitAndReadResult(true, text);
        const withoutVault = await submitAndReadResult(false, text);
        expect(withVault).toBe(withoutVault);
        expect(withVault).toContain('No results');
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
