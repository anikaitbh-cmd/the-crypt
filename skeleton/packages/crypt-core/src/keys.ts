/**
 * Salt generation and PBKDF2-SHA256 key derivation.
 *
 * Security properties guaranteed here:
 *   - Salt is 16 cryptographically-random bytes (Requirement 1.2).
 *   - Derived key is AES-GCM 256-bit with extractable: false, so key bytes
 *     can never be read from JavaScript (design decision: non-extractable keys).
 *   - Default iteration count is 600,000 (Requirement 1.1, 1.3).
 *   - Two independent calls with the same (passphrase, salt) produce keys
 *     whose encrypt/decrypt operations are interchangeable (Requirement 1.1, 1.3).
 *     Key-byte equality is intentionally unobservable.
 */

/**
 * Generate a fresh 16-byte random salt via `crypto.getRandomValues`.
 *
 * Each vault gets exactly one salt, stored unencrypted in IndexedDB so that
 * the correct key can be re-derived from the passphrase on unlock. Storing the
 * salt in plaintext is correct — the salt is not secret; it prevents
 * precomputed dictionary attacks across vaults (Requirement 1.2).
 */
export function generateSalt(): Uint8Array {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  return salt;
}

/**
 * Derive a non-extractable AES-GCM-256 key from a passphrase and salt via
 * PBKDF2-SHA256.
 *
 * @param passphrase  - UTF-8 string supplied by the user.
 * @param salt        - 16-byte random value from `generateSalt()`.
 * @param iterations  - PBKDF2 iteration count; defaults to 600,000.
 * @returns           A `CryptoKey` with `extractable: false` and usages
 *                    `['encrypt', 'decrypt']`. Key bytes are never accessible
 *                    from JavaScript.
 *
 * Requirements: 1.1, 1.2, 1.3
 */
export async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations = 600_000,
): Promise<CryptoKey> {
  // Step 1: import the passphrase string as a raw PBKDF2 key material handle.
  // 'raw' means the UTF-8 bytes of the passphrase become the key material.
  const passphraseBytes = new TextEncoder().encode(passphrase);

  // Copy the salt into a plain ArrayBuffer-backed view. TS 5.7's generic
  // Uint8Array<ArrayBufferLike> is not assignable to BufferSource, and callers
  // may pass a view over a SharedArrayBuffer; WebCrypto requires a plain
  // ArrayBuffer. The copy is 16 bytes.
  const saltBytes = new Uint8Array(salt);

  const baseKey = await crypto.subtle.importKey(
    'raw',
    passphraseBytes,
    { name: 'PBKDF2' },
    false, // base key is non-extractable too
    ['deriveKey'],
  );

  // Step 2: derive the final AES-GCM key with PBKDF2-SHA256 at the specified
  // iteration count. extractable: false ensures the key bytes never leave the
  // WebCrypto subsystem.
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable: key material is never readable from JS
    ['encrypt', 'decrypt'],
  );
}
