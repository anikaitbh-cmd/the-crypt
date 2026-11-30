/**
 * Property-based tests for the crypto layer (src/crypto.ts, src/keys.ts).
 *
 * **Feature: crypt-core, Property 4: Record encrypt/decrypt round-trip**
 * **Feature: crypt-core, Property 6: IV and ciphertext uniqueness**
 */

import * as fc from 'fast-check';
import { encryptRecord, decryptRecord } from '../../src/crypto.js';
import { deriveKey, generateSalt } from '../../src/keys.js';

// ---------------------------------------------------------------------------
// Shared key — derived once outside fc.assert to avoid 100 × 600k PBKDF2
// iterations.  One key is sufficient to test the crypto round-trip because
// we're testing encryptRecord/decryptRecord, not key derivation.
// ---------------------------------------------------------------------------
let sharedKey: CryptoKey;

beforeAll(async () => {
  const salt = generateSalt();
  sharedKey = await deriveKey('test-passphrase', salt);
});

// ---------------------------------------------------------------------------
// Arbitrary JSON generator — covers the shapes called out in the design:
//   nested objects, arrays, Unicode (including astral-plane chars), empty
//   strings, and large payloads.
// ---------------------------------------------------------------------------
const jsonRecord = fc.jsonValue({
  // Bump depthSize so we reliably produce nested structures.
  depthSize: 'medium',
  // includeNaN/includeUndefined are false (default) — JSON doesn't survive them.
});

// ---------------------------------------------------------------------------
// Property 4: Record encrypt/decrypt round-trip
//
// For all JSON-serializable records `r` and all record ids,
// `decryptRecord(key, await encryptRecord(key, id, r))` returns a value
// deep-equal to `r`.
//
// **Validates: Requirements 2.1, 2.3**
// ---------------------------------------------------------------------------
describe('Property 4 — Record encrypt/decrypt round-trip', () => {
  it('decryptRecord(encryptRecord(key, id, r)) deep-equals r for arbitrary JSON records', async () => {
    // **Feature: crypt-core, Property 4: Record encrypt/decrypt round-trip**
    await fc.assert(
      fc.asyncProperty(
        jsonRecord,
        fc.string(), // arbitrary record id (also AES-GCM AAD)
        async (record, id) => {
          const sealed = await encryptRecord(sharedKey, id, record);
          const decrypted = await decryptRecord(sharedKey, sealed);
          expect(decrypted).toEqual(record);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 6: IV and ciphertext uniqueness
//
// For all records, encrypting the same record 10 times produces 10 distinct
// IVs and 10 distinct ciphertexts.  A fresh 96-bit IV is generated per call,
// so even identical plaintexts produce unique sealed envelopes.
//
// **Validates: Requirements 2.1, 2.2**
// ---------------------------------------------------------------------------
describe('Property 6 — IV and ciphertext uniqueness', () => {
  it('encrypting the same record 10 times yields 10 distinct IVs and ciphertexts', async () => {
    // **Feature: crypt-core, Property 6: IV and ciphertext uniqueness**
    await fc.assert(
      fc.asyncProperty(jsonRecord, fc.string(), async (record, id) => {
        const N = 10;
        const sealings = await Promise.all(
          Array.from({ length: N }, () => encryptRecord(sharedKey, id, record)),
        );

        // Encode each IV / ciphertext as a hex string for Set comparison.
        const toHex = (bytes: Uint8Array) =>
          Array.from(bytes)
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');

        const ivSet = new Set(sealings.map((s) => toHex(s.iv)));
        const ctSet = new Set(sealings.map((s) => toHex(s.ciphertext)));

        expect(ivSet.size).toBe(N);
        expect(ctSet.size).toBe(N);
      }),
      { numRuns: 100 },
    );
  });
});
