/**
 * Property-based tests for the storage layer (src/storage.ts) running against
 * fake-indexeddb.
 *
 * **Feature: crypt-core, Property 5: Nothing in IndexedDB is plaintext**
 * **Feature: crypt-core, Property 8: Failed unlock is non-destructive**
 */

import * as fc from 'fast-check';
import { arbRecord, arbPassphrase } from '../generators.js';
import { freshDb, dumpRaw, searchDump } from '../fixtures/fakeIdb.js';
import { encryptRecord, decryptRecord } from '../../src/crypto.js';
import { deriveKey, generateSalt } from '../../src/keys.js';
import { putRecord, getRecord } from '../../src/storage.js';
import { VaultLockedError } from '../../src/errors.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Encode a Uint8Array as a hex string for comparisons. */
function toHex(arr: Uint8Array): string {
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Byte-for-byte equality of two Uint8Arrays. */
function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Extract the 24-character marker from a generated record. */
function markerOf(record: Record<string, unknown>): string {
  const m = record['__marker__'];
  if (typeof m !== 'string' || m.length !== 24) {
    throw new Error('arbRecord did not produce a 24-char __marker__ field');
  }
  return m;
}

// ---------------------------------------------------------------------------
// Shared key for Property 5 — one PBKDF2 derivation in beforeAll so the 100
// iterations do not each pay 600k PBKDF2 iterations.
// ---------------------------------------------------------------------------
let prop5Key: CryptoKey;

beforeAll(async () => {
  prop5Key = await deriveKey('storage-property-5', generateSalt());
});

// ---------------------------------------------------------------------------
// Property 5: Nothing in IndexedDB is plaintext
//
// For all records r containing a random 24-character alphanumeric marker in
// a field, after writing r's sealed form to the records store, the raw dump
// of every object store in the fake-indexeddb database does not contain the
// marker string.
//
// **Validates: Requirements 2.2, 2.4**
// ---------------------------------------------------------------------------
// **Feature: crypt-core, Property 5: Nothing in IndexedDB is plaintext**
describe('Property 5 — Nothing in IndexedDB is plaintext', () => {
  it('the 24-char plaintext marker never appears in the raw database dump', async () => {
    await fc.assert(
      fc.asyncProperty(arbRecord, async (record) => {
        const marker = markerOf(record);
        const id = crypto.randomUUID();

        // Fresh, isolated database per iteration.
        const { dbName, db } = await freshDb();
        try {
          const sealed = await encryptRecord(prop5Key, id, record);
          await putRecord(db, sealed);

          // Sanity: the sealed record is actually in the store.
          const stored = await getRecord(db, id);
          expect(stored).toBeDefined();
        } finally {
          db.close();
        }

        // Raw dump of every store — marker must not appear anywhere.
        const dump = await dumpRaw(dbName);
        expect(searchDump(dump, marker)).toBe(false);
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 8: Failed unlock is non-destructive
//
// For all vaults of size >= 1, attempting to decrypt a stored record with a
// key derived from a wrong passphrase throws VaultLockedError, and the raw
// database dump before and after the failed attempt is byte-identical.
//
// **Validates: Requirement 3.4**
// ---------------------------------------------------------------------------
// **Feature: crypt-core, Property 8: Failed unlock is non-destructive**
describe('Property 8 — Failed unlock is non-destructive', () => {
  it(
    'a failed decrypt-with-wrong-key leaves the raw dump byte-identical',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          // Two distinct passphrases: correct and wrong.
          fc
            .tuple(arbPassphrase, arbPassphrase)
            .filter(([a, b]) => a !== b),
          // Vault of 1–5 records.
          fc.array(arbRecord, { minLength: 1, maxLength: 5 }),
          async ([correctPass, wrongPass], records) => {
            const salt = generateSalt();
            // Low iteration count: this property is about non-destructive
            // failure, not the KDF cost. 200 derivations at 600,000
            // iterations is what timed out under the parallel suite.
            const correctKey = await deriveKey(correctPass, salt, 1_000);
            const wrongKey = await deriveKey(wrongPass, salt, 1_000);

            const { dbName, db } = await freshDb();
            try {
              // Write the whole vault encrypted under the correct key.
              const ids: string[] = [];
              for (const record of records) {
                const id = crypto.randomUUID();
                ids.push(id);
                const sealed = await encryptRecord(correctKey, id, record);
                await putRecord(db, sealed);
              }

              // Snapshot before the failed attempt.
              const before = await dumpRaw(dbName);

              // Attempt to read + decrypt every record with the WRONG key.
              // Every attempt must throw VaultLockedError (swallowed).
              for (const id of ids) {
                const stored = await getRecord(db, id);
                expect(stored).toBeDefined();
                await expect(
                  decryptRecord(wrongKey, stored!),
                ).rejects.toBeInstanceOf(VaultLockedError);
              }

              // Snapshot after.
              const after = await dumpRaw(dbName);

              // Byte-identical.
              expect(bytesEqual(before, after)).toBe(true);
              if (!bytesEqual(before, after)) {
                // Failure detail for shrinking output.
                throw new Error(
                  `dump changed: before ${toHex(before).slice(0, 64)}… after ${toHex(after).slice(0, 64)}…`,
                );
              }
            } finally {
              db.close();
            }
          },
        ),
        { numRuns: 100 },
      );
    },
    60_000,
  );
});
