/**
 * Shared fast-check generators for crypt-core property tests.
 *
 * These generators are consumed by every property test file
 * (keys, crypto, storage, vaultSession, exportFormat, sessionModel,
 * noNetworkRuntime). Keep the exported API stable: later tasks import
 * `arbRecord`, `arbPassphrase`, `arbSalt`, `arbVault`, `arbCorruption`,
 * and `arbActionSeq` directly.
 *
 * _Requirements: cross-cutting constraint 3 (property-based testing stack)_
 */

import * as fc from 'fast-check';

// ---------------------------------------------------------------------------
// Marker
// ---------------------------------------------------------------------------

const ALPHANUMERIC = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const ALPHANUMERIC_CHARS = ALPHANUMERIC.split('');

/**
 * Arbitrary 24-character alphanumeric marker. Properties 5 and 12 embed this
 * in every generated record's `__marker__` field and then search for it in
 * raw IndexedDB dumps and export bytes. A 24-character random alphanumeric
 * string effectively cannot appear in ciphertext or random bytes by chance.
 */
export const arbMarker: fc.Arbitrary<string> = fc.stringOf(
  fc.constantFrom(...ALPHANUMERIC_CHARS),
  { minLength: 24, maxLength: 24 },
);

// --------------------------------------------------------------------------
// JSON-faithful values
// --------------------------------------------------------------------------

/**
 * Replace every -0 with 0, recursively. JSON.stringify turns -0 into "0", so
 * a -0 can never survive an encrypt/decrypt round trip and vitest's toEqual
 * treats -0 and +0 as different. Reproduced: fc.jsonValue() yields -0 about
 * once per 3000 samples, which made Property 4 fail intermittently.
 * This only fixes the generator; encryptRecord/decryptRecord are unchanged.
 */
export function normalizeNegativeZero(value: unknown): unknown {
  if (Object.is(value, -0)) return 0;
  if (Array.isArray(value)) return value.map(normalizeNegativeZero);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      Object.defineProperty(out, k, {
        value: normalizeNegativeZero(v),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  return value;
}

/** fc.jsonValue() restricted to values that JSON.parse(JSON.stringify(v)) returns unchanged. */
export const arbJsonFaithful: fc.Arbitrary<unknown> = fc
  .jsonValue({ depthSize: 'medium' })
  .map(normalizeNegativeZero);

// --------------------------------------------------------------------------
// arbRecord
// --------------------------------------------------------------------------

/**
 * Recursive JSON value generator: nested objects and arrays (bounded depth),
 * strings (printable, full Unicode, empty, and large ~32–64 KB payloads),
 * numbers, booleans, null.
 */
const arbJsonValue: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
  self: fc.oneof(
    { arbitrary: fc.constant(null), weight: 2 },
    { arbitrary: fc.boolean(), weight: 2 },
    { arbitrary: fc.integer({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }), weight: 2 },
    // Only finite doubles, with -0 mapped to 0: NaN and +-Infinity become null
    // under JSON, and -0 becomes 0, so none of them survive a round trip.
    { arbitrary: fc.double({ noDefaultInfinity: true, noNaN: true }).map((d) => (Object.is(d, -0) ? 0 : d)), weight: 1 },
    // strings: printable, grapheme, full Unicode incl. astral-plane, empty, large
    { arbitrary: fc.string({ minLength: 0, maxLength: 200 }), weight: 3 },
    { arbitrary: fc.string({ minLength: 0, maxLength: 500, unit: 'grapheme' }), weight: 2 },
    { arbitrary: fc.fullUnicodeString({ minLength: 0, maxLength: 200 }), weight: 3 },
    // large payload: 32–64 KB string so a serialized record can reach 64 KB
    { arbitrary: fc.string({ minLength: 32 * 1024, maxLength: 64 * 1024 }), weight: 1 },
    // nested structure
    { arbitrary: fc.dictionary(fc.string({ minLength: 0, maxLength: 32, unit: 'grapheme' }), tie('self') as fc.Arbitrary<unknown>, { maxKeys: 5 }), weight: 2 },
    { arbitrary: fc.array(tie('self') as fc.Arbitrary<unknown>, { minLength: 0, maxLength: 6 }), weight: 2 },
  ),
})).self;

/**
 * Arbitrary record: a JSON-shaped object with a random 24-character
 * alphanumeric marker in the dedicated `__marker__` field (Properties 5
 * and 12 rely on that field to prove no plaintext leaks into IndexedDB
 * or export bytes).
 */
export const arbRecord: fc.Arbitrary<Record<string, unknown>> = fc
  .record({
    marker: arbMarker,
    data: fc.dictionary(
      fc.string({ minLength: 0, maxLength: 32, unit: 'grapheme' }),
      arbJsonValue,
      { maxKeys: 8 },
    ),
  })
  .map(({ marker, data }) => ({
    ...data,
    __marker__: marker,
  }));

// ---------------------------------------------------------------------------
// arbPassphrase
// ---------------------------------------------------------------------------

const arbBasePassphrase = fc
  .array(fc.fullUnicodeString({ minLength: 1, maxLength: 6 }), {
    minLength: 1,
    maxLength: 5,
  })
  .map((parts) => parts.join(' '))
  .filter((s) => s.length > 0);

/**
 * Near-miss transform: flip the case of a random character.
 */
function flipCase(s: string, index: number): string {
  if (index >= s.length) return s;
  const ch = s[index]!;
  const flipped = ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase();
  return s.slice(0, index) + flipped + s.slice(index + 1);
}

/**
 * Near-miss transform: pad with leading/trailing whitespace.
 */
function padWhitespace(s: string, pad: string): string {
  return pad + s + pad;
}

/**
 * Near-miss transform: single-character edit (insert, delete, or substitute)
 * at a random position.
 */
function singleEdit(s: string, pos: number, newChar: string): string {
  const p = Math.min(pos, s.length - 1);
  const mode = p % 3; // 0 = insert, 1 = delete, 2 = substitute
  if (s.length === 0) return newChar; // never empty
  if (mode === 0) return s.slice(0, p) + newChar + s.slice(p);
  if (mode === 1) return s.slice(0, p) + s.slice(p + 1);
  return s.slice(0, p) + newChar + s.slice(p + 1);
}

const EDIT_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789 \t'.split('');

/**
 * Arbitrary passphrase: a base passphrase or one of its near-miss variants
 * (case flip, whitespace padding, single-character edit). Never empty.
 */
export const arbPassphrase: fc.Arbitrary<string> = fc
  .oneof(
    // base
    arbBasePassphrase,
    // case flip of a random character
    arbBasePassphrase.chain((s) =>
      fc
        .nat(s.length - 1)
        .map((i) => flipCase(s, i)),
    ),
    // whitespace padding
    arbBasePassphrase.chain((s) =>
      fc
        .constantFrom(' ', '\t', '\n', '  ', '\u00a0')
        .map((pad) => padWhitespace(s, pad)),
    ),
    // single edit: insert / delete / substitute
    arbBasePassphrase.chain((s) =>
      fc
        .nat(Math.max(0, s.length - 1))
        .chain((pos) =>
          fc.constantFrom(...EDIT_CHARS).map((c) => singleEdit(s, pos, c)),
        ),
    ),
  )
  .filter((s) => s.length > 0);

// ---------------------------------------------------------------------------
// arbSalt
// ---------------------------------------------------------------------------

/** Exactly 16 random bytes — the salt size mandated by the design. */
export const arbSalt: fc.Arbitrary<Uint8Array> = fc.uint8Array({
  minLength: 16,
  maxLength: 16,
});

// ---------------------------------------------------------------------------
// arbVault
// ---------------------------------------------------------------------------

/** A vault worth of records: 0–50 records, each from `arbRecord`. */
export const arbVault: fc.Arbitrary<Record<string, unknown>[]> = fc.array(
  arbRecord,
  { minLength: 0, maxLength: 50 },
);

// ---------------------------------------------------------------------------
// arbCorruption
// ---------------------------------------------------------------------------

/**
 * A corruption function: takes bytes and returns a corrupted copy.
 * One of: truncation (drop last N bytes), single-byte bit flip,
 * or append random bytes at the end.
 */
export type CorruptionFn = (bytes: Uint8Array) => Uint8Array;

/** Truncate: drop the last N bytes (N chosen per call, ≥1). */
function truncate(drop: number): CorruptionFn {
  return (bytes) => {
    const dropN = Math.min(drop, Math.max(0, bytes.length - 1));
    return bytes.slice(0, Math.max(0, bytes.length - dropN));
  };
}

/** Flip one bit in one random byte. */
function bitFlip(byteIndex: number, bitIndex: number): CorruptionFn {
  return (bytes) => {
    if (bytes.length === 0) return bytes.slice();
    const out = bytes.slice();
    const i = byteIndex % out.length;
    out[i] = (out[i]! ^ (1 << (bitIndex % 8))) & 0xff;
    return out;
  };
}

/** Append random bytes at the end. */
function append(extra: Uint8Array): CorruptionFn {
  return (bytes) => {
    const out = new Uint8Array(bytes.length + extra.length);
    out.set(bytes, 0);
    out.set(extra, bytes.length);
    return out;
  };
}

/** Corruption-function generator: truncate / bit-flip / append. */
export const arbCorruption: fc.Arbitrary<CorruptionFn> = fc.oneof(
  // truncation: drop last 1–16 bytes
  fc.integer({ min: 1, max: 16 }).map((n) => truncate(n)),
  // single-byte bit flip at a random byte/bit position
  fc
    .record({ byteIndex: fc.nat(1_000_000), bitIndex: fc.integer({ min: 0, max: 7 }) })
    .map(({ byteIndex, bitIndex }) => bitFlip(byteIndex, bitIndex)),
  // append 1–16 random bytes
  fc.uint8Array({ minLength: 1, maxLength: 16 }).map((extra) => append(extra)),
);

// ---------------------------------------------------------------------------
// arbActionSeq
// ---------------------------------------------------------------------------

/** Session actions for the Property 15/16 state-machine model. */
export type Action =
  | { type: 'unlock' }
  | { type: 'get'; id: string }
  | { type: 'put'; record: Record<string, unknown> }
  | { type: 'quickExit' }
  | { type: 'exorcise' };

const arbId = fc.option(
  fc.string({ minLength: 1, maxLength: 36, unit: 'grapheme' }),
  { nil: undefined, depthSize: 'xsmall' },
);

const arbAction: fc.Arbitrary<Action> = fc.oneof(
  fc.constant<Action>({ type: 'unlock' }),
  arbId.map((id): Action => ({ type: 'get', id: id ?? 'missing-id' })),
  arbRecord.map((record): Action => ({ type: 'put', record })),
  fc.constant<Action>({ type: 'quickExit' }),
  fc.constant<Action>({ type: 'exorcise' }),
);

/** Sequence of 1–20 session actions (Properties 15 and 16). */
export const arbActionSeq: fc.Arbitrary<Action[]> = fc.array(arbAction, {
  minLength: 1,
  maxLength: 20,
});
