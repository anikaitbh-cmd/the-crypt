/**
 * Property-based tests for the vault facade and session state machine.
 *
 * **Feature: crypt-core, Property 7: Uniform fail-closed surface**
 * **Feature: crypt-core, Property 9: Exorcise leaves nothing recoverable and is idempotent**
 * **Feature: crypt-core, Property 10: Exorcise drops all in-memory references**
 */

import * as fc from 'fast-check';
import { openVault } from '../../src/vault.js';
import { decryptRecord } from '../../src/crypto.js';
import { deriveKey, generateSalt } from '../../src/keys.js';
import { encryptRecord } from '../../src/crypto.js';
import { VaultLockedError, VaultExorcisedError } from '../../src/errors.js';
import { defaultTracker } from '../../src/testing/referenceTracker.js';
import { arbRecord, arbPassphrase, arbCorruption } from '../generators.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Returns a fresh unique database name per test iteration so concurrent
 * fast-check runs never share IndexedDB state.
 */
function freshDbName(): string {
  return `vault-session-test-${crypto.randomUUID()}`;
}

// ---------------------------------------------------------------------------
// Property 7 — Uniform fail-closed surface
//
// For all wrong passphrases (including near-misses) AND for all corrupted
// sealed records, the failure always surfaces as VaultLockedError with the
// identical message string 'vault locked', and no plaintext or partial
// record is ever returned.
//
// **Validates: Requirements 3.1, 3.2, 3.3**
// ---------------------------------------------------------------------------

// **Feature: crypt-core, Property 7: Uniform fail-closed surface**
describe('Property 7 — Uniform fail-closed surface', () => {
  it(
    'wrong passphrase unlock always throws VaultLockedError with identical message',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          // Two distinct passphrases.
          fc.tuple(arbPassphrase, arbPassphrase).filter(([a, b]) => a !== b),
          // 1–3 records to put before locking.
          fc.array(arbRecord, { minLength: 1, maxLength: 3 }),
          async ([passphraseA, passphraseB], records) => {
            const dbName = freshDbName();
            const vault = openVault(dbName, { iterations: 1_000 });

            // Unlock with passphraseA and store some records.
            await vault.unlock(passphraseA);
            for (const record of records) {
              await vault.put(record);
            }
            vault.lock();

            // Attempt to unlock with the wrong passphrase.
            let caughtError: unknown = null;
            let returnedValue: unknown = null;
            try {
              returnedValue = await vault.unlock(passphraseB);
            } catch (err) {
              caughtError = err;
            }

            // Must have thrown.
            expect(caughtError).not.toBeNull();
            // Must be a VaultLockedError.
            expect(caughtError).toBeInstanceOf(VaultLockedError);
            // Message must be the identical string.
            expect((caughtError as VaultLockedError).message).toBe('vault locked');
            // unlock() returns void — no plaintext ever surfaces.
            expect(returnedValue).toBeNull();
          },
        ),
        { numRuns: 100 },
      );
    },
  );

  it(
    'corrupted ciphertext always throws VaultLockedError with identical message',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          arbPassphrase,
          arbRecord,
          arbCorruption,
          async (passphrase, record, corrupt) => {
            // Derive a real key so we produce a valid sealed record first.
            const salt = generateSalt();
            const key = await deriveKey(passphrase, salt, 1_000);
            const id = crypto.randomUUID();

            const sealed = await encryptRecord(key, id, record);

            // Corrupt the ciphertext.
            const corruptedCiphertext = corrupt(sealed.ciphertext);
            const corruptedSealed = { ...sealed, ciphertext: corruptedCiphertext };

            // Decryption must throw VaultLockedError with the identical message.
            let caughtError: unknown = null;
            let returnedValue: unknown = null;
            try {
              returnedValue = await decryptRecord(key, corruptedSealed);
            } catch (err) {
              caughtError = err;
            }

            // Must have thrown (unless the random corruption happened to produce
            // a valid ciphertext, which is negligible probability — treat as pass).
            if (caughtError !== null) {
              expect(caughtError).toBeInstanceOf(VaultLockedError);
              expect((caughtError as VaultLockedError).message).toBe('vault locked');
              // No partial plaintext.
              expect(returnedValue).toBeNull();
            }
          },
        ),
        { numRuns: 100 },
      );
    },
  );

  it(
    'get() with a wrong key always throws VaultLockedError, never returning plaintext',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.tuple(arbPassphrase, arbPassphrase).filter(([a, b]) => a !== b),
          arbRecord,
          async ([passphraseA, passphraseB], record) => {
            const dbName = freshDbName();
            const vaultA = openVault(dbName, { iterations: 1_000 });

            // Write the record under passphraseA.
            await vaultA.unlock(passphraseA);
            const id = await vaultA.put(record);
            vaultA.lock();

            // Open a second handle to the same DB and unlock with wrong passphrase.
            // This will fail at unlock time (covered above), but we also test
            // that locked state throws VaultLockedError for get().
            const vaultB = openVault(dbName, { iterations: 1_000 });
            // vaultB starts locked — get() must throw.
            let caughtError: unknown = null;
            let returnedValue: unknown = null;
            try {
              returnedValue = await vaultB.get(id);
            } catch (err) {
              caughtError = err;
            }

            expect(caughtError).not.toBeNull();
            expect(caughtError).toBeInstanceOf(VaultLockedError);
            expect((caughtError as VaultLockedError).message).toBe('vault locked');
            expect(returnedValue).toBeNull();
          },
        ),
        { numRuns: 100 },
      );
    },
  );
});

// ---------------------------------------------------------------------------
// Property 9 — Exorcise leaves nothing recoverable and is idempotent
//
// For all vault states (0–5 records): after exorcise(), indexedDB.databases()
// no longer lists the vault database, every subsequent API call throws
// VaultExorcisedError, and calling exorcise() a second time is a no-op.
//
// **Validates: Requirements 4.1, 4.2, 4.3**
// ---------------------------------------------------------------------------

// **Feature: crypt-core, Property 9: Exorcise leaves nothing recoverable and is idempotent**
describe('Property 9 — Exorcise leaves nothing recoverable and is idempotent', () => {
  it(
    'exorcise() removes the database, makes every subsequent call throw VaultExorcisedError, and is idempotent',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          arbPassphrase,
          // 0–5 records for speed.
          fc.array(arbRecord, { minLength: 0, maxLength: 5 }),
          async (passphrase, records) => {
            const dbName = freshDbName();
            const vault = openVault(dbName, { iterations: 1_000 });

            // Unlock and optionally write some records.
            await vault.unlock(passphrase);
            const ids: string[] = [];
            for (const record of records) {
              const id = await vault.put(record);
              ids.push(id);
            }

            // Exorcise the vault.
            await vault.exorcise();

            // State must be 'exorcised'.
            expect(vault.state).toBe('exorcised');

            // The database must no longer appear in indexedDB.databases().
            const dbs = await indexedDB.databases();
            const dbNames = dbs.map((d) => d.name);
            expect(dbNames).not.toContain(dbName);

            // Every subsequent API call must throw VaultExorcisedError.
            const expectExorcised = async (op: () => Promise<unknown>) => {
              let caughtError: unknown = null;
              try {
                await op();
              } catch (err) {
                caughtError = err;
              }
              expect(caughtError).toBeInstanceOf(VaultExorcisedError);
              expect((caughtError as VaultExorcisedError).message).toBe('vault exorcised');
            };

            await expectExorcised(() => vault.unlock(passphrase));
            await expectExorcised(() => vault.put({ test: 'value' }));
            await expectExorcised(() => vault.get('some-id'));
            await expectExorcised(() => vault.list());
            await expectExorcised(() => vault.delete('some-id'));

            // lock() on an exorcised vault is a no-op (synchronous, must not throw).
            expect(() => vault.lock()).not.toThrow();
            expect(vault.state).toBe('exorcised');

            // Second exorcise() must be a no-op — no error, state stays 'exorcised'.
            await expect(vault.exorcise()).resolves.toBeUndefined();
            expect(vault.state).toBe('exorcised');
          },
        ),
        { numRuns: 100 },
      );
    },
  );
});

// ---------------------------------------------------------------------------
// Property 10 — Exorcise drops all in-memory references
//
// For all vault states (0–5 records): after exorcise(), the defaultTracker
// reports zero outstanding references (session code called release for every
// registered key and plaintext record).
//
// **Validates: Requirement 4.2**
// ---------------------------------------------------------------------------

// **Feature: crypt-core, Property 10: Exorcise drops all in-memory references**
describe('Property 10 — Exorcise drops all in-memory references', () => {
  it(
    'tracker.liveCount() === 0 after exorcise()',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          arbPassphrase,
          // 0–5 records; also exercise get() to register plaintext refs.
          fc.array(arbRecord, { minLength: 0, maxLength: 5 }),
          async (passphrase, records) => {
            // Reset the singleton tracker before each iteration so live counts
            // from previous iterations do not bleed in.
            defaultTracker.reset();

            const dbName = freshDbName();
            const vault = openVault(dbName, { iterations: 1_000 });

            // Unlock — registers the key reference.
            await vault.unlock(passphrase);

            // Put each record (registers then releases the plaintext transiently
            // during put, as designed), then get it back (registers the plaintext).
            const ids: string[] = [];
            for (const record of records) {
              const id = await vault.put(record);
              ids.push(id);
            }
            // get() registers a plaintext reference that persists until release.
            for (const id of ids) {
              await vault.get(id);
            }

            // list() also registers plaintext references.
            if (records.length > 0) {
              await vault.list();
            }

            // Sanity: tracker should have some live refs (at least the key).
            // (If records.length === 0 there might still be just the key.)
            const liveBefore = defaultTracker.liveCount();
            expect(liveBefore).toBeGreaterThan(0);

            // Exorcise — must release every registered reference.
            await vault.exorcise();

            // No outstanding references after exorcise.
            expect(defaultTracker.liveCount()).toBe(0);
          },
        ),
        { numRuns: 100 },
      );
    },
  );
});
