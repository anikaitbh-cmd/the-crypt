# Design Document — crypt-core

## Overview

crypt-core is the shared TypeScript package at `skeleton/packages/crypt-core` that every ghost app (witness, cycle) imports. It is the only code in the monorepo that touches WebCrypto or IndexedDB. It provides:

- Passphrase-derived, **non-extractable** AES-GCM 256-bit keys via PBKDF2-SHA256 (600,000 iterations, random 16-byte salt).
- Encrypted record storage in IndexedDB: no plaintext record, field, or passphrase is ever persisted.
- A fail-closed unlock path with a single generic `VaultLockedError` for every failure source.
- An exorcise operation that deletes the database and salt, aborts in-flight operations, releases every registered reference via the reference tracker, and drops every in-memory reference to keys and plaintext records.
- An encrypted export/import container format with a self-describing header.
- The two disguise React components, `Disguise` and `QuickExit`, which render a decoy-first interface, accept a secret gesture, and drop the key on quick exit while preserving the vault on disk.
- Zero network requests, enforced statically and at runtime.

All crypto runs in the browser via WebCrypto. The package makes no network requests and contains no Node-specific APIs in runtime code. Property-based tests use fast-check against fake-indexeddb and jsdom.

### Design decisions and rationale

- **Non-extractable keys.** The AES-GCM `CryptoKey` is created with `extractable: false`. The key bytes never exist in a form JavaScript can read, so no accidental logging, serialization, or export of key material is possible. Consequence: key derivation determinism (P1.1) is observable only as *decryption equivalence* across two derivations, not as key-byte equality. This is the accepted, approved semantics.
- **Reference dropping, not zeroing.** WebCrypto keys cannot be zeroed from JavaScript. `lock()` and `exorcise()` therefore *release every registered reference* via the reference tracker and drop every in-memory key and plaintext record reference (session state nulled, contexts torn down), letting garbage collection reclaim them. The design makes no "zeroing" claims.
- **One generic error.** Wrong passphrase, corrupted ciphertext, truncated export, and bit-flipped data all surface as the identical `VaultLockedError` with the identical message. No error message, type, or structure distinguishes which step failed.
- **`idb` as the only IndexedDB dependency.** Steering mandates the stack (Vite, React, TS strict, `idb`, fast-check, Vitest) and forbids new dependencies without asking; `idb` is already on the approved list. The abstraction is thin: the storage layer uses transactions and typed stores but no higher-level features that would obscure what is persisted.
- **Records are opaque JSON.** crypt-core serializes whatever JSON-serializable object the app supplies. It adds no schema beyond a string `id`, which keeps the package app-agnostic and makes the record generator for property tests trivially powerful (arbitrary nested JSON).
- **Marker-based plaintext detection.** P2.2 and P12 both embed a random 24-character alphanumeric marker in each test record, then search for it in the raw database dump (P2.2) and in the Export_File bytes (P12). Using a 24-character marker is stronger and less brittle than matching arbitrary substrings of the serialized record — a random 4-character substring can appear in random ciphertext by chance, while a 24-character random alphanumeric marker effectively cannot. No substring matching of serialized records is attempted.

## Architecture

Four layers, strictly one-directional. Only the React layer is imported by apps; only the crypto layer touches WebCrypto; only the storage layer touches IndexedDB.

```mermaid
flowchart TD
    subgraph apps [Ghost Apps (witness, cycle)]
        A[App code + Decoy UI]
    end
    subgraph core [crypt-core]
        R[React layer: Disguise, QuickExit, SessionProvider]
        V[Vault facade / session state machine]
        E[Export/Import container format]
        S[Storage layer over idb]
        C[Crypto layer over WebCrypto]
        ERR[Errors module]
    end
    IDB[(IndexedDB)]
    WC[WebCrypto]

    A --> R
    R --> V
    V --> E
    V --> S
    V --> C
    E --> C
    S --> C
    C --> WC
    S --> IDB
    ERR -. used by all .-> V
```

### Layer responsibilities

1. **Crypto layer** (`crypto.ts`, `keys.ts`): salt generation, key derivation, record encryption/decryption, whole-payload encryption for export. Pure-ish: every function takes the key/IV/data and returns bytes or a `CryptoKey`; no IndexedDB access.
2. **Storage layer** (`storage.ts`): typed IndexedDB access via `idb`. Owns the database schema, the salt record, the encrypted record store, and the raw-dump helper used by P2.2. Never sees plaintext records: it stores `{id, iv, ciphertext}` blobs only.
3. **Vault facade / state machine** (`vault.ts`, `state/machine.ts`): the `VaultHandle` public API plus the internal session state machine (`locked` / `unlocked` / `exorcised`, with an `AbortController` per in-flight export/import). Enforces fail-closed semantics, exorcise sequencing, and import atomicity.
4. **Export/import format** (`exportFormat.ts`): the self-describing container. Pure functions over `Uint8Array` — fully property-testable with no mocks.
5. **React layer** (`components/`): `Disguise`, `QuickExit`, and the session context. Renders decoy-first, pins the tab title, detects the secret gesture and Esc/triple-tap, and drives `VaultHandle.lock()` on quick exit.

### Request lifecycle

- **Unlock:** app (via `Disguise`) calls `unlock(passphrase)` → storage reads salt → crypto derives key → storage reads all record headers? No: unlock derives the key and verifies it by decrypting a stored **vault verifier** (a small known-plaintext check value encrypted with the derived key). A wrong passphrase fails the verifier or the first record; either way the caller sees only `VaultLockedError`. Records are decrypted lazily on `get`/`list`, never in bulk during unlock.
- **Write:** `put(record)` → serialize → encrypt (fresh IV, id as additional data) → single IndexedDB transaction.
- **Read:** `get(id)` → load `{iv, ciphertext}` → decrypt with id as additional data → deserialize → return. Any decrypt failure maps to `VaultLockedError` (or `VaultExorcisedError` post-exorcise) and discards partial state.
- **Exorcise:** abort in-flight operation → delete the database → delete the salt → release every registered key and plaintext reference on the tracker → null all session references → state `exorcised`.

## Components and Interfaces

### Package layout

```
skeleton/packages/crypt-core/
  src/
    index.ts              # public API barrel
    errors.ts
    keys.ts               # salt + PBKDF2 derivation + key registry
    crypto.ts             # AES-GCM encrypt/decrypt of records and payloads
    storage.ts            # idb wrapper: stores, salt, raw dump helper
    vault.ts              # VaultHandle facade, unlock/put/get/list/delete
    exportFormat.ts       # container write/parse, header round-trip
    exorcise.ts           # wipe sequencing + in-flight abort
    state/machine.ts      # session state machine (also the P6.1 model)
    components/Disguise.tsx
    components/QuickExit.tsx
    components/SessionProvider.tsx
    testing/referenceTracker.ts   # register/release call-counting fixture (test-only subpath)
  tests/
    generators.ts         # fast-check generators: records, vaults, passphrases, actions
    properties/*.test.ts  # one test per design property, 100+ iterations
    fixtures/fakeIdb.ts
    fixtures/jsdomNetwork.ts
    static/noNetwork.test.ts
  package.json            # exports: "." and "./testing"
```

### Public API (TypeScript)

```ts
// errors.ts
/** The single generic failure. Same message for every cause. */
export class VaultLockedError extends Error {
  readonly name = 'VaultLockedError' as const;
  constructor() { super('vault locked'); }   // identical for all causes
}
/** Any operation attempted after exorcise. */
export class VaultExorcisedError extends Error {
  readonly name = 'VaultExorcisedError' as const;
  constructor() { super('vault exorcised'); }
}
/** Import over an existing vault with a different salt without confirmation. */
export class ImportConflictError extends Error { /* ... */ }

// keys.ts
export function generateSalt(): Uint8Array;                    // 16 bytes
export async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations?: number,                                          // default 600_000
): Promise<CryptoKey>;                                          // extractable: false, AES-GCM 256

// crypto.ts
export interface SealedRecord { id: string; iv: Uint8Array; ciphertext: Uint8Array; }
export async function encryptRecord(
  key: CryptoKey, id: string, record: unknown,
): Promise<SealedRecord>;                                       // fresh 96-bit IV, id as additional data
export async function decryptRecord(
  key: CryptoKey, sealed: SealedRecord,
): Promise<unknown>;                                            // throws VaultLockedError on any failure

// vault.ts
export type RecordId = string;
export type VaultState = 'empty' | 'locked' | 'unlocked' | 'exorcised';

export interface VaultHandle {
  readonly state: VaultState;
  unlock(passphrase: string): Promise<void>;                    // VaultLockedError on failure
  put(record: Record<string, unknown>): Promise<RecordId>;      // assigns id if absent
  get(id: RecordId): Promise<unknown>;                           // VaultLockedError | VaultExorcisedError
  list(): Promise<Record<string, unknown>[]>;                   // stable sort by id
  delete(id: RecordId): Promise<void>;
  lock(): void;                                                 // QuickExit path: drop key refs, keep vault
  exorcise(): Promise<void>;                                     // full wipe, aborts in-flight ops
}

export function openVault(dbName: string): VaultHandle;

// exportFormat.ts
export interface ExportHeader {
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-GCM-256';
  app: string;
  recordCount: number;
  createdAt: string;                                            // ISO 8601
}
export function writeHeader(header: ExportHeader): Uint8Array;  // pure
export function parseHeader(bytes: Uint8Array): ExportHeader;   // pure; throws VaultLockedError on malformed
export async function exportVault(
  handle: VaultHandle, passphrase: string,
): Promise<Uint8Array>;                                          // full container bytes
export interface ImportOptions { confirmOverwrite: boolean; }
export async function importVault(
  dbName: string, file: Uint8Array, passphrase: string, opts: ImportOptions,
): Promise<VaultHandle>;                                        // fails closed per R3/R5.3

// components
export interface GestureConfig { /* opaque; defined per app, e.g. key sequence or tap pattern */ }
export function Disguise(props: {
  decoy: React.ReactNode;            // fully functional cover app
  decoyTitle: string;                // always the tab title
  gesture: GestureConfig;
  realApp: React.ReactNode;         // mounted only after successful unlock
  vault: VaultHandle;
}): JSX.Element;
export function QuickExit(props: { onExit: () => void }): null;   // Esc key or triple-tap
export function SessionProvider(props: { vault: VaultHandle; children: React.ReactNode }): JSX.Element;
```

Notes on the API surface:

- `put` accepts a plain object; crypt-core assigns a `crypto.randomUUID()` id if the app did not supply one, and returns the id. The id is stored in plaintext (it is the AAD binding) but carries no user data.
- `lock()` is synchronous: it does not touch IndexedDB, so it is safe to call from a keydown handler with no awaitable window.
- `openVault(dbName)`: each app passes its own database name (e.g. `'witness-vault'`), so multiple ghost apps on one origin keep separate vaults.
- After `exorcise()`, every method on the handle throws `VaultExorcisedError`, satisfying R4.3.

### Disguise component

`Disguise` owns three render modes: `decoy`, `prompt`, `unlocked`.

- On mount, the component renders the `decoy` node and immediately pins `document.title = decoyTitle` via an effect that also restores the title on every transition and on unmount (R6.5). The real-app node is **never mounted** in `decoy` or `prompt` modes, so no real-app DOM exists to leak (R6.1, R6.3).
- The secret gesture (per-app config) is detected by a gesture hook on the decoy container. On detection, mode moves to `prompt`: a passphrase input (labeled, keyboard-reachable, WCAG 2.2 AA per steering) that calls `vault.unlock(passphrase)`.
- Success: mode `unlocked`, real app mounts inside `<QuickExit>` wrapper. Failure or cancel: mode returns to `decoy`, the prompt unmounts, no history entry is created, and the title never changed. The error is swallowed into a generic "unlock failed" hint — no step detail.
- `QuickExit` registers a capture-phase `keydown` listener for `Escape` on `window` and a pointer triple-tap detector (3 taps within 800 ms on the document). On trigger it calls `vault.lock()` synchronously, then `onExit()` so the parent resets mode to `decoy`, clearing all visible real-app state. The vault on disk is untouched (R6.6).

### Session state machine

```mermaid
stateDiagram-v2
    [*] --> empty : openVault
    empty --> unlocked : unlock (creates salt + verifier)
    empty --> exorcised : exorcise
    unlocked --> locked : lock() (QuickExit)
    locked --> unlocked : unlock
    unlocked --> exorcised : exorcise
    locked --> exorcised : exorcise
    unlocked --> unlocked : export/import (in-flight, abortable)
```

The same transition table is implemented twice: once as the production `state/machine.ts` and once as the plain-object reference model inside the P6.1 property test. `exorcise` from any non-`exorcised` state first aborts the active `AbortController`, then deletes the database, then releases and nulls every registered key and plaintext reference (calling `release` on the reference tracker for each), then sets `exorcised`. `lock()` likewise releases every registered key and plaintext reference before dropping them. Re-invoking `exorcise` in state `exorcised` is a no-op (P4.2 idempotence).

### Import atomicity

Import never decrypts into the destination store incrementally. It (1) parses and validates the header, (2) derives the key, (3) decrypts the whole record collection into a local array — any failure here fails closed with the destination untouched, (4) checks the salt against the existing vault; if different, requires `confirmOverwrite: true` else `ImportConflictError`, (5) writes the new records and salt in a **single IndexedDB transaction** that first clears the old store. The old and new vaults are never both present on disk, and plaintext only ever exists in memory during the transaction commit path.

### Zero-network enforcement

- Runtime code contains no invocation of `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, or `navigator.sendBeacon`, and no remote URLs. The static test greps all `.ts`/`.tsx` files under the package, excluding lines that contain only an `http://www.w3.org/` namespace URI (SVG/XML boilerplate).
- Every app embedding crypt-core ships a CSP meta tag with at minimum `connect-src 'none'` (per the no-network steering doc), which enforces the rule at the browser level even if a bug slips through.
- Decoy assets are bundled by Vite from the app package; no CDN scripts, remote fonts, or external images.
- A jsdom runtime test installs failing stubs for `fetch`/`WebSocket`/`sendBeacon` and runs randomized action sequences; zero calls may occur.

## Data Models

### IndexedDB schema (per vault database)

```
database: `${dbName}`                     // e.g. "witness-vault"
object store "meta" (keyPath: "key")
  { key: "salt",   value: Uint8Array(16) }          // unencrypted, per R1.2
  { key: "verifier", value: { iv, ciphertext } }    // unlock check value
  { key: "version", value: number }                 // schema version
object store "records" (keyPath: "id")
  { id: string, iv: Uint8Array(12), ciphertext: Uint8Array }
```

Nothing else is stored. No plaintext record, field, or passphrase ever enters any store (R2.2); the marker-based raw dump test enforces this over the entire database.

### Record envelope

```ts
interface StoredRecord {          // what sits in IndexedDB
  id: string;                     // crypto.randomUUID() — also the AES-GCM additional data
  iv: Uint8Array;                 // 96-bit, fresh per encryption
  ciphertext: Uint8Array;         // AES-GCM(JSON.stringify(record))
}
```

### Export container (v1)

```
offset  size  field
0       4     magic "CRYP"
4       2     version (u16, = 1)
6       4     header length (u32, big-endian)
10      N     header JSON (UTF-8): ExportHeader
10+N    16    salt
10+N+16 12    IV
...     ...   ciphertext = AES-GCM(JSON of all records, key = deriveKey(passphrase, salt))
```

The header carries the KDF parameters (`PBKDF2-SHA256`, 600,000) and cipher (`AES-GCM-256`) so future iterations can raise parameters compatibly (R5.5). `writeHeader`/`parseHeader` are pure byte-level functions with a round-trip property (P5.4). Malformed headers, wrong magic, or unsupported versions throw the generic `VaultLockedError` — import failures reveal nothing about which step failed.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT applies to this feature: the crypto, storage, and export-format layers are functions over large input spaces (arbitrary JSON records, passphrases, vaults, byte mutations), and the React layer is model-checkable via an action-sequence state machine. Properties below were consolidated during prework reflection (R1.1≡R1.3; R2.3/R2.4 subsumed by P2.2; P3.1/P3.3 merged; P4.1/P4.3 merged; R7.1–R7.3 consolidated).

### Property 1: Key derivation decrypt-equivalence

For all `(passphrase, salt)` pairs, a record encrypted under one `deriveKey(passphrase, salt)` derivation decrypts under a second, independent `deriveKey(passphrase, salt)` derivation. (Non-extractable keys make key-byte equality unobservable; decryption equivalence is the specified semantics.)

**Validates: Requirements 1.1, 1.3**

### Property 2: Key separation

For all passphrases and all `saltA ≠ saltB`, data encrypted under `deriveKey(passphrase, saltA)` fails to decrypt under `deriveKey(passphrase, saltB)`, and vice versa. (Works in combination with Property 9 to fully cover salt uniqueness.)

**Validates: Requirements 1.2**

### Property 3: Salt generation

For every generated salt: the salt is exactly 16 bytes, and within a sample of 10,000 generations no two salts are equal.

**Validates: Requirements 1.2**

### Property 4: Record encrypt/decrypt round-trip

For all JSON-serializable records `r` (generators: nested objects, arrays, Unicode, empty strings, large payloads) and all record ids, `decryptRecord(encryptRecord(key, id, r))` returns a value deep-equal to `r`, and `put(r)` followed by `get(id)` returns `r` after unlock.

**Validates: Requirements 2.1, 2.3**

### Property 5: Nothing in IndexedDB is plaintext

For all records `r` containing a random 24-character alphanumeric marker in a field, after `put(r)` and re-lock, the raw dump of every object store in the fake-indexeddb database does not contain the marker string.

**Validates: Requirements 2.2, 2.4**

### Property 6: IV and ciphertext uniqueness

For all records and all `n ≥ 2`, encrypting the same record `n` times yields `n` distinct IVs and `n` distinct ciphertexts, while `put` of the same record id remains idempotent at the record level.

**Validates: Requirements 2.1, 2.2**

### Property 7: Uniform fail-closed surface

For all wrong passphrases (including near-misses: case flips, whitespace variants, single-character edits) and all corrupted sealed records (truncated, bit-flipped, appended ciphertexts), the thrown error is `VaultLockedError` with the identical message string, and no plaintext, partial record, or partial field is ever returned.

**Validates: Requirements 3.1, 3.2, 3.3**

### Property 8: Failed unlock is non-destructive

For all vaults of size ≥ 1, a failed unlock leaves the raw database dump byte-identical to the pre-attempt dump, and a subsequent correct unlock succeeds.

**Validates: Requirements 3.4**

### Property 9: Exorcise leaves nothing recoverable and is idempotent

For all vault states (0, 1, many records; export in progress): after `exorcise()`, `indexedDB.databases()` no longer lists the vault database, the salt is absent, every subsequent API call throws `VaultExorcisedError`, and `exorcise(); exorcise()` ends in the same state as a single `exorcise()` with no error.

**Validates: Requirements 4.1, 4.2, 4.3**

### Property 10: Exorcise drops all in-memory references

For all vault states, after `exorcise()` the register/release reference-tracking fixture reports zero outstanding (registered-but-not-released) references to keys and plaintext records, because the session code calls `release` for every registered key and plaintext reference during `exorcise()`. (Reference dropping, not zeroing — non-extractable WebCrypto keys cannot be zeroed from JavaScript.)

**Validates: Requirements 4.2**

### Property 11: Export/import round-trip returns identical records

For all vaults `V` (random record counts, contents, orderings), `importVault(exportVault(V, passphrase), passphrase)` on a fresh database yields a vault whose record list is deep-equal to `V`'s modulo stable sort by id.

**Validates: Requirements 5.1, 5.2**

### Property 12: Export contains no plaintext

For all vaults where each generated record in the test vault carries the same random 24-character alphanumeric marker used by Property 5, the marker never appears anywhere in the Export_File bytes. (No substring matching of serialized records is attempted — a random 4-character substring can collide with random ciphertext by chance; the 24-character marker effectively cannot.)

**Validates: Requirements 5.1**

### Property 13: Corrupted export fails closed

For all exports and all single-byte mutations of the ciphertext, import throws the generic `VaultLockedError` and the destination vault remains unchanged.

**Validates: Requirements 5.3**

### Property 14: Container header round-trip

For all valid `ExportHeader` values, `parseHeader(writeHeader(x))` deep-equals `x`; malformed byte strings (random prefixes, truncations) throw the generic error.

**Validates: Requirements 5.5**

### Property 15: Session state-machine model (QuickExit / disguise)

For all action sequences over `{unlock, get, put, quickExit, exorcise}` executed against a real `VaultHandle` (fake-indexeddb), the observable outcomes match the reference model: after `quickExit` the register/release reference-tracking fixture reports zero outstanding references (the session releases every registered key and plaintext reference on `lock()`) and `get` returns `VaultLockedError`; after `put; quickExit; unlock` the put record is returned (vault preserved); the first visible frame is always the Decoy and real-app DOM is absent until successful unlock (checked in jsdom render sequences).

**Validates: Requirements 6.1, 6.2, 6.4, 6.6**

### Property 16: Runtime no-network

For all randomized action sequences (the Property 15 generator) executed in jsdom with failing `fetch`/`WebSocket`/`sendBeacon` stubs, zero network calls occur.

**Validates: Requirements 7.1, 7.2 (runtime aspect)**

### Static checks (not PBT, per prework)

- **S1 (R7.1, R7.3):** source grep over all `.ts`/`.tsx` files under the package for `(fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|@import\s+url|https?://)`, excluding lines that contain only an `http://www.w3.org/` namespace URI. Zero matches required. Deterministic, run on every test pass.
- **S2 (R7.2):** the production bundle output is scanned for remote resource URLs; zero matches.

**Validates: Requirements 7.1, 7.2, 7.3**

## Error Handling

| Condition | Thrown | Observable detail |
|---|---|---|
| Wrong passphrase at unlock | `VaultLockedError` | None — same message as every other decrypt failure |
| Corrupted ciphertext at read | `VaultLockedError` | None — identical to wrong passphrase |
| Truncated/bit-flipped/appended export file | `VaultLockedError` | None — no distinction of which check failed |
| Malformed export header / bad magic / unsupported version | `VaultLockedError` | None |
| Any operation after exorcise | `VaultExorcisedError` | None |
| Import over different-salt vault without confirmation | `ImportConflictError` | Conflict existence only (no vault contents) |
| IndexedDB quota or transaction failure | `VaultLockedError` at read paths; opaque `Error` at write paths retried once | No crypto-step detail |

Fail-closed discipline (R3): every decrypt operation runs inside a scope where partial results are held in a local variable; on throw, the variable is dropped before the error is re-thrown as `VaultLockedError`. There is no code path that returns a partially decrypted list. A failed unlock never writes to IndexedDB, so the vault is untouched (R3.4). Failed imports decrypt fully in memory before touching the destination transaction, so a failure leaves the destination unchanged.

Exorcise during an in-flight export/import: the session's `AbortController` is aborted, the operation's promise rejects with `VaultLockedError`, the database is deleted, every registered key and plaintext reference is released via the reference tracker, and state is set to `exorcised` (R4.4).

## Testing Strategy

**Stack (per steering):** Vitest, fast-check, fake-indexeddb, jsdom. Property tests run a minimum of 100 iterations each. Every property test is tagged with a comment in the form `**Feature: crypt-core, Property {number}: {property text}**` referencing its design property above. Each correctness property gets exactly one property-based test file under `tests/properties/`.

**Approved dev dependencies:** `fake-indexeddb`, `jsdom`, and `@testing-library/react` are the sanctioned test-only dependencies alongside the existing Vitest and fast-check stack. No additional test dependencies may be introduced without explicit approval.

### Test architecture

- **Generators** (`tests/generators.ts`): `fc.record()` — arbitrary JSON-shaped values (nested objects, arrays, Unicode strings including astral-plane characters, empty strings, payloads up to 64 KB); `fc.passphrase()` — including near-miss transforms (case flip, whitespace pad, single edit); `fc.vault()` — 0–50 records; `fc.corruption()` — truncation, single-byte flip, append; `fc.actionSeq()` — sequences over `{unlock, get, put, quickExit, exorcise}` used by both Property 15 and Property 16.
- **fake-indexeddb** (`fixtures/fakeIdb.ts`): a fresh database per run, plus `dumpDatabase(dbName)` returning the serialized bytes of every store — the substrate for Properties 5, 8, and 9. `indexedDB.databases()` is patched where the fake lacks it.
- **Reference tracker** (`src/testing/referenceTracker.ts`, exported via the `crypt-core/testing` subpath): an explicit register/release call-counting fixture. Session code MUST call `register` for every key and plaintext record reference it holds, and MUST call `release` for each during `lock()` and `exorcise()`. The fixture counts outstanding (registered-but-not-released) references; `tracker.liveCount()` must equal 0 after those operations. Property 10 asserts `tracker.liveCount() === 0` after exorcise; Property 15 asserts the same after quickExit. The fixture imports nothing from runtime code beyond the registration hooks so it cannot hold references itself. (WeakRef is not used — test environments cannot force garbage collection, making WeakRef.deref() results unreliable in tests.)
- **jsdom network instrumentation** (`fixtures/jsdomNetwork.ts`): installs `fetch`, `WebSocket`, and `navigator.sendBeacon` stubs that throw and count; Property 16 asserts the count stays 0 across randomized action sequences.
- **State-machine model** (Property 15): a plain object implementing the transition table from the Architecture section; after each real action, outcomes (`get` result or thrown error type) are compared against the model's expectation.

### Dual testing approach

- **Property tests** (Properties 1–16): one fast-check test each, `fc.assert(prop, { numRuns: 100 })` minimum, run against fake-indexeddb and jsdom.
- **Unit / example tests:** concrete unlock success flow, passphrase-prompt cancel returns to decoy with no residual DOM (R6.3), tab title pinned to decoy title in every mode (R6.5), Esc and triple-tap both trigger quickExit, import confirmation gate requires `confirmOverwrite`, empty-vault export, record with empty-string fields, and import over an existing vault with a different salt.
- **Static checks** (S1, S2): the source grep and bundle URL scan, run in the normal Vitest pass so they cannot be forgotten.
- **Integration:** each ghost app's e2e (Playwright, per steering) verifies its real decoy mounts with crypt-core wired in; crypt-core itself needs no network-dependent integration tests since it never leaves the browser.

### What is explicitly not tested

- Timing side channels (out of scope per the approved revision to R3.3 — only error type and message equality are asserted).
- Key-byte equality across derivations (impossible with non-extractable keys; Property 1 is the specified substitute).
- WebCrypto's own correctness (tested by the platform; we test our wrapping).
