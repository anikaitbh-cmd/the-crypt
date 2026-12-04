/**
 * Property-based test for hasVault.
 *
 * **Feature: witness-app, Property 9: hasVault reports existence without side effects**
 */

import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasVault, openVault } from '../../src/vault.js';
import { openDb, readSalt, readVerifier } from '../../src/storage.js';
import { arbPassphrase } from '../generators.js';

function freshDbName(): string {
  return `has-vault-test-${crypto.randomUUID()}`;
}

/** Read the raw salt and verifier through a short-lived connection. */
async function snapshot(dbName: string) {
  const db = await openDb(dbName);
  try {
    const salt = await readSalt(db);
    const verifier = await readVerifier(db);
    return {
      salt: salt === undefined ? undefined : Array.from(salt),
      verifier:
        verifier === undefined
          ? undefined
          : { iv: Array.from(verifier.iv), ciphertext: Array.from(verifier.ciphertext) },
    };
  } finally {
    db.close();
  }
}

/**
 * Spy on every IndexedDB object-store method that mutates data.
 *
 * `openDb` writes the schema-version marker (`{ key: 'version' }`) when it
 * first creates a database. That is schema setup, not vault state, so it is
 * the one write we tolerate; see `unexpectedWrites`.
 */
function spyOnWrites() {
  const proto = IDBObjectStore.prototype;
  return (['put', 'add', 'delete', 'clear'] as const).map((method) => vi.spyOn(proto, method));
}

function unexpectedWrites(spies: ReturnType<typeof spyOnWrites>): unknown[][] {
  return spies
    .flatMap((spy) => spy.mock.calls as unknown[][])
    .filter((args) => (args[0] as { key?: string } | undefined)?.key !== 'version');
}

afterEach(() => {
  vi.restoreAllMocks();
});

// **Feature: witness-app, Property 9: hasVault reports existence without side effects**
describe('Property 9 — hasVault reports existence without side effects', () => {
  it('returns false for a missing vault and creates no salt or verifier and performs no writes', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), async (suffix) => {
        const dbName = `${freshDbName()}-${suffix}`;
        const writes = spyOnWrites();

        // Repeated calls must stay side-effect free.
        expect(await hasVault(dbName)).toBe(false);
        expect(await hasVault(dbName)).toBe(false);

        expect(unexpectedWrites(writes)).toEqual([]);
        vi.restoreAllMocks();

        const after = await snapshot(dbName);
        expect(after.salt).toBeUndefined();
        expect(after.verifier).toBeUndefined();
      }),
      { numRuns: 100 },
    );
  });

  it('returns true after unlock creates the vault, leaving salt and verifier byte-for-byte unchanged', async () => {
    await fc.assert(
      fc.asyncProperty(arbPassphrase, async (passphrase) => {
        const dbName = freshDbName();
        const vault = openVault(dbName, { iterations: 1_000 });
        await vault.unlock(passphrase);
        vault.lock();

        const before = await snapshot(dbName);
        expect(before.salt).toBeDefined();
        expect(before.verifier).toBeDefined();

        const writes = spyOnWrites();
        expect(await hasVault(dbName)).toBe(true);
        expect(await hasVault(dbName)).toBe(true);
        expect(unexpectedWrites(writes)).toEqual([]);
        vi.restoreAllMocks();

        expect(await snapshot(dbName)).toEqual(before);
      }),
      { numRuns: 100 },
    );
  });

  it('flips from false to true once a vault is created via unlock', async () => {
    await fc.assert(
      fc.asyncProperty(arbPassphrase, async (passphrase) => {
        const dbName = freshDbName();
        expect(await hasVault(dbName)).toBe(false);

        const vault = openVault(dbName, { iterations: 1_000 });
        await vault.unlock(passphrase);

        expect(await hasVault(dbName)).toBe(true);
        vault.lock();
      }),
      { numRuns: 50 },
    );
  });
});
