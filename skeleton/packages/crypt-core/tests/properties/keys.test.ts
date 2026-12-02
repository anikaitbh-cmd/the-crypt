/**
 * Property-based tests for the crypto/keys layer.
 *
 * **Feature: crypt-core, Property 1: Key derivation decrypt-equivalence**
 * **Feature: crypt-core, Property 2: Key separation**
 * **Feature: crypt-core, Property 3: Salt generation**
 */

import * as fc from 'fast-check';
import { generateSalt, deriveKey } from '../../src/keys.js';
import { encryptRecord, decryptRecord } from '../../src/crypto.js';
import { VaultLockedError } from '../../src/errors.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Reduced PBKDF2 iteration count for properties that do not test the production default. */
const TEST_ITERATIONS = 1_000;

/** Encode a Uint8Array to a hex string for unique-set membership checks. */
function toHex(arr: Uint8Array): string {
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Arbitrary passphrase: at least one character, broad Unicode range so the
 * generator exercises multi-byte UTF-8 encoding paths.
 */
const arbPassphrase = fc.string({ minLength: 1 });

/**
 * Arbitrary 16-byte salt as a Uint8Array.
 * We use fc.uint8Array so fast-check can shrink it; this is distinct from the
 * real generateSalt() path, which is exercised by Property 3.
 */
const arbSalt = fc.uint8Array({ minLength: 16, maxLength: 16 });

/**
 * Arbitrary JSON-serializable record (simple object with string values).
 * Enough variety to exercise encryptRecord/decryptRecord without needing the
 * full generators.ts suite (which arrives with task 4.3).
 */
const arbRecord = fc.record({
  field: fc.string(),
  num: fc.integer(),
});

// ---------------------------------------------------------------------------
// Property 1: Key derivation decrypt-equivalence
// ---------------------------------------------------------------------------

// **Feature: crypt-core, Property 1: Key derivation decrypt-equivalence**
// For all (passphrase, salt) pairs, a record encrypted under one deriveKey()
// derivation MUST decrypt under a second independent deriveKey() derivation.
// Non-extractable keys make byte equality unobservable; decrypt equivalence is
// the specified semantics. (Validates: Requirements 1.1, 1.3)
// Cost note: this property runs at the production 600,000 iterations on purpose
// (it proves the default parameters work end to end). Each run does two
// derivations, and each derivation takes roughly 0.1-0.3 s, more when other
// test files compete for CPU. 100 runs (200 derivations) exceeded the 30 s
// timeout under the parallel suite, so it runs 25 times (50 derivations, well
// above the 20-run floor) with an explicit 180 s timeout.
describe('Property 1: Key derivation decrypt-equivalence', () => {
  it(
    'decrypts under a second independent derivation with the same (passphrase, salt)',
    async () => {
      await fc.assert(
        fc.asyncProperty(arbPassphrase, arbSalt, arbRecord, async (passphrase, salt, record) => {
          const id = crypto.randomUUID();

          // Derive two independent keys from the same inputs.
          const key1 = await deriveKey(passphrase, salt);
          const key2 = await deriveKey(passphrase, salt);

          // Encrypt under key1, decrypt under key2.
          const sealed = await encryptRecord(key1, id, record);
          const decrypted = await decryptRecord(key2, sealed);

          expect(decrypted).toEqual(record);
        }),
        { numRuns: 25 },
      );
    },
    180_000,
  );
});

// ---------------------------------------------------------------------------
// Property 2: Key separation
// ---------------------------------------------------------------------------

// **Feature: crypt-core, Property 2: Key separation**
// For all passphrases and all saltA ≠ saltB, data encrypted under
// deriveKey(passphrase, saltA) fails to decrypt under deriveKey(passphrase, saltB),
// throwing VaultLockedError. (Validates: Requirement 1.2)
describe('Property 2: Key separation', () => {
  it(
    'throws VaultLockedError when decrypting with a key derived from a different salt',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          arbPassphrase,
          // Generate two salts that are guaranteed to differ.
          fc
            .tuple(arbSalt, arbSalt)
            .filter(([a, b]) => toHex(a) !== toHex(b)),
          arbRecord,
          async (passphrase, [saltA, saltB], record) => {
            const id = crypto.randomUUID();

            // Low iteration count: salt separation does not depend on the
            // iteration count (Property 1 covers the 600,000 default), and
            // 200 derivations at 600k would time out under the parallel suite.
            const keyA = await deriveKey(passphrase, saltA, TEST_ITERATIONS);
            const keyB = await deriveKey(passphrase, saltB, TEST_ITERATIONS);

            // Encrypt with saltA-derived key.
            const sealed = await encryptRecord(keyA, id, record);

            // Decrypting with saltB-derived key must throw VaultLockedError.
            await expect(decryptRecord(keyB, sealed)).rejects.toBeInstanceOf(
              VaultLockedError,
            );
          },
        ),
        { numRuns: 100 },
      );
    },
    60_000,
  );
});

// ---------------------------------------------------------------------------
// Property 3: Salt generation
// ---------------------------------------------------------------------------

// **Feature: crypt-core, Property 3: Salt generation**
// Every generated salt is exactly 16 bytes; within a sample of 10,000
// generated salts no two are equal. (Validates: Requirement 1.2)
describe('Property 3: Salt generation', () => {
  it('generates salts that are exactly 16 bytes', () => {
    // 100 quick length checks via fast-check (no async needed).
    fc.assert(
      fc.property(fc.constant(null), () => {
        const salt = generateSalt();
        expect(salt).toBeInstanceOf(Uint8Array);
        expect(salt.byteLength).toBe(16);
      }),
      { numRuns: 100 },
    );
  });

  it('produces 10,000 unique salts with no duplicates', () => {
    const COUNT = 10_000;
    const seen = new Set<string>();

    for (let i = 0; i < COUNT; i++) {
      const hex = toHex(generateSalt());
      // A collision here would be astronomically unlikely (birthday bound on
      // 2^128 values) — if it fires, the RNG is broken.
      expect(seen.has(hex)).toBe(false);
      seen.add(hex);
    }

    expect(seen.size).toBe(COUNT);
  });
});
