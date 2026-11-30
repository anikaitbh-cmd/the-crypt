# Implementation Plan: crypt-core

## Overview

crypt-core is the shared TypeScript package at `skeleton/packages/crypt-core` that all ghost apps import. It is the only package in the monorepo that touches WebCrypto and IndexedDB. Implementation proceeds bottom-up through the four layers (crypto → storage → vault facade / export format → React), with property tests written alongside each layer using fast-check, fake-indexeddb, and jsdom. Every property test file carries a `**Feature: crypt-core, Property {number}: {property text}**` comment. Test-related sub-tasks marked with `*` are optional; all others are required.

## Tasks

- [x] 1. Scaffold the crypt-core package
  - Create `skeleton/packages/crypt-core` with `src/`, `src/components/`, `src/state/`, `src/testing/`, `tests/`, `tests/properties/`, `tests/fixtures/`, `tests/static/`
  - Write `package.json` with subpath exports: `"."` → `src/index.ts` build output and `"./testing"` → the reference tracker (per design "Public API" and "Package layout")
  - Write `tsconfig.json` with strict mode, DOM and ES2022+ lib (WebCrypto, IndexedDB, React JSX)
  - Configure Vitest (workspace-compatible) with jsdom environment and fake-indexeddb setup; add dev dependencies: `idb`, `fake-indexeddb`, `jsdom`, `@testing-library/react`, `fast-check`, `vitest`
  - Create an empty `src/index.ts` barrel that will be filled in as modules land
  - _Requirements: 1.1, 2.1, 7.1 (stack constraints); design "Architecture"_

- [x] 2. Implement the errors module
  - [x] 2.1 Write `src/errors.ts`
    - `VaultLockedError` with the identical message `'vault locked'` for every cause (wrong passphrase, corrupted ciphertext, malformed export header)
    - `VaultExorcisedError` with message `'vault exorcised'` for any post-exorcise operation
    - `ImportConflictError` for import over an existing vault with a different salt without confirmation
    - Export all three from `src/index.ts`
    - _Requirements: 3.1, 3.3, 4.3, 5.4_

- [x] 3. Implement the crypto layer
  - [x] 3.1 Write `src/keys.ts`
    - `generateSalt(): Uint8Array` — exactly 16 bytes via `crypto.getRandomValues`
    - `deriveKey(passphrase, salt, iterations = 600_000): Promise<CryptoKey>` — PBKDF2-SHA256 → AES-GCM 256, `extractable: false`
    - _Requirements: 1.1, 1.2, 1.3_
  - [x] 3.2 Write `src/crypto.ts`
    - `SealedRecord { id, iv, ciphertext }`
    - `encryptRecord(key, id, record)` — fresh 96-bit IV, record id as AES-GCM additional data, `JSON.stringify(record)` as plaintext
    - `decryptRecord(key, sealed)` — throws `VaultLockedError` on any failure, never returns partial plaintext
    - _Requirements: 2.1, 2.3, 3.1_

- [x] 4. Crypto layer property tests
  - [x] 4.1 Write `tests/properties/keys.test.ts`
    - **Property 1: Key derivation decrypt-equivalence** (Validates: Requirements 1.1, 1.3)
    - **Property 2: Key separation** (Validates: Requirements 1.2)
    - **Property 3: Salt generation** (Validates: Requirements 1.2)
    - 100+ fast-check iterations; arbitrary passphrases, fixed and generated salts
  - [x] 4.2 Write `tests/properties/crypto.test.ts`
    - **Property 4: Record encrypt/decrypt round-trip** (Validates: Requirements 2.1, 2.3)
    - **Property 6: IV and ciphertext uniqueness** (Validates: Requirements 2.1, 2.2)
    - Use `fc.record()` generator: nested JSON, arrays, Unicode, empty strings, large payloads
  - [x] 4.3 Write `tests/generators.ts`
    - `fc.record()`, `fc.passphrase()` (with near-miss transforms: case flip, whitespace pad, single edit), `fc.vault()` (0–50 records), `fc.corruption()` (truncate, bit-flip, append), `fc.actionSeq()` over `{unlock, get, put, quickExit, exorcise}`
    - Consumed by tasks 4.1, 4.2 and all later property tests
    - _Requirements: cross-cutting constraint 3_

- [x] 5. Implement the storage layer
  - [x] 5.1 Write `src/storage.ts`
    - `idb` wrapper opening the vault database with `meta` (keyPath `key`) and `records` (keyPath `id`) stores, schema version
    - Salt read/write, verifier read/write on the `meta` store
    - `put/get/list/delete` of `StoredRecord { id, iv, ciphertext }` — never touches plaintext
    - `dumpDatabase(dbName)` helper that serializes every store for test inspection (P5, P8, P9 substrate); patched `indexedDB.databases()` where the fake lacks it
    - _Requirements: 1.2, 2.1, 2.2, 2.4_
  - [x] 5.2 Write `tests/fixtures/fakeIdb.ts`
    - Fresh fake-indexeddb database per run, `dumpDatabase` wiring, `indexedDB.databases()` polyfill
    - _Requirements: 2.4_

- [x] 6. Storage layer property tests
  - [x] 6.1 Write `tests/properties/storage.test.ts`
    - **Property 5: Nothing in IndexedDB is plaintext** (Validates: Requirements 2.2, 2.4) — random 24-character alphanumeric marker per record, absent from raw store dump
    - **Property 8: Failed unlock is non-destructive** (Validates: Requirements 3.4) — byte-identical dump before/after failed unlock
    - Run against fake-indexeddb

- [x] 7. Implement the vault facade and session state machine
  - [x] 7.1 Write `src/state/machine.ts`
    - Transition table: `empty/locked/unlocked/exorcised`; `unlock`, `lock`, `exorcise` transitions per the design state diagram
    - `AbortController` per in-flight export/import; exorcise aborts it first
  - [x] 7.2 Write `src/vault.ts`
    - `openVault(dbName): VaultHandle` with `state`, `unlock`, `put` (assigns `crypto.randomUUID()` id), `get`, `list` (stable sort by id), `delete`, `lock()` (synchronous, drops key refs, keeps vault), `exorcise()` (abort → delete DB → delete salt → release refs → state `exorcised`)
    - Unlock verifies via the stored verifier; wrong passphrase or first-record failure → `VaultLockedError` only; vault on disk untouched
    - Post-exorcise every method throws `VaultExorcisedError`
    - Lock and exorcise call `release` on the reference tracker for every registered key and plaintext record reference
    - _Requirements: 3.1–3.4, 4.1–4.4, 6.6_
  - [x] 7.3 Write `src/testing/referenceTracker.ts`
    - Register/release call-counting fixture; `tracker.liveCount()` must be 0 after `lock()` and `exorcise()`
    - Session code calls `register` for every key and plaintext record reference it holds; exported via the `./testing` subpath
    - _Requirements: 4.2, 6.4_
  - [x] 7.4 Write `src/exorcise.ts`
    - Wipe sequencing: abort in-flight operation, delete database, delete salt, release/null every registered reference, set state `exorcised`; idempotent re-invocation
    - _Requirements: 4.1, 4.2, 4.4_

- [ ] 8. Vault/session property tests
  - [ ] 8.1 Write `tests/properties/vaultSession.test.ts`
    - **Property 7: Uniform fail-closed surface** (Validates: Requirements 3.1, 3.2, 3.3) — near-miss passphrases × corrupted sealed records, identical error type and message
    - **Property 9: Exorcise leaves nothing recoverable and is idempotent** (Validates: Requirements 4.1, 4.2, 4.3) — `indexedDB.databases()` no longer lists the DB, subsequent calls throw `VaultExorcisedError`
    - **Property 10: Exorcise drops all in-memory references** (Validates: Requirements 4.2) — `tracker.liveCount() === 0` after exorcise
    - Run against fake-indexeddb

- [ ] 9. Implement export/import container format
  - [ ] 9.1 Write `src/exportFormat.ts` (pure header functions)
    - `writeHeader(header): Uint8Array` / `parseHeader(bytes): ExportHeader` — magic `CRYP`, u16 version, u32 big-endian header length, header JSON
    - Malformed bytes, wrong magic, unsupported version → `VaultLockedError`
    - _Requirements: 5.5_
  - [ ] 9.2 Implement `exportVault` / `importVault`
    - Export: serialize all records, encrypt collection under a key derived from the passphrase, emit container bytes (format tag, KDF params, salt, IV, ciphertext)
    - Import: parse header, verify KDF parameters, derive key, decrypt the whole collection in memory (any failure fails closed, destination untouched), salt-conflict gate requiring `confirmOverwrite: true` else `ImportConflictError`, then a single IndexedDB transaction that clears and rewrites — never both vaults on disk
    - _Requirements: 5.1–5.5_
  - [ ] 9.3 Write `tests/properties/exportFormat.test.ts`
    - **Property 11: Export/import round-trip returns identical records** (Validates: Requirements 5.1, 5.2)
    - **Property 12: Export contains no plaintext** (Validates: Requirements 5.1) — the 24-char marker never appears in Export_File bytes
    - **Property 13: Corrupted export fails closed** (Validates: Requirements 5.3) — single-byte mutations of the ciphertext, destination unchanged
    - **Property 14: Container header round-trip** (Validates: Requirements 5.5) — `parseHeader(writeHeader(x))` deep-equals `x`; malformed inputs throw the generic error

- [ ] 10. Implement the React layer
  - [ ] 10.1 Write `src/components/SessionProvider.tsx`
    - React context carrying the `VaultHandle`; exposes session state to children
  - [ ] 10.2 Write `src/components/Disguise.tsx`
    - Three render modes: `decoy`, `prompt`, `unlocked`; real-app node never mounted in decoy/prompt modes
    - Pins `document.title = decoyTitle` on mount, every transition, and unmount
    - Gesture detection hook on the decoy container; passphrase prompt calls `vault.unlock()`; failure/cancel returns to decoy with no history entry, no residual DOM, generic failure hint
    - WCAG 2.2 AA: labeled, keyboard-reachable prompt
    - _Requirements: 6.1, 6.2, 6.3, 6.5_
  - [ ] 10.3 Write `src/components/QuickExit.tsx`
    - Capture-phase `keydown` for `Escape` on `window`; triple-tap detector (3 taps within 800 ms); calls `vault.lock()` synchronously then `onExit()`; vault on disk untouched
    - _Requirements: 6.4, 6.6_
  - [ ] 10.4 Fill `src/index.ts` barrel
    - Export the full public API: errors, keys, crypto, `openVault`, export/import functions, `Disguise`, `QuickExit`, `SessionProvider`, shared types
    - _Requirements: cross-cutting constraint 2 (apps import neither IndexedDB nor WebCrypto directly)_

- [ ] 11. Component property tests and unit tests
  - [ ] 11.1 Write `tests/properties/sessionModel.test.ts`
    - **Property 15: Session state-machine model (QuickExit / disguise)** (Validates: Requirements 6.1, 6.2, 6.4, 6.6) — action sequences checked against the reference model; `tracker.liveCount() === 0` after quickExit; `put; quickExit; unlock` returns the record; first visible frame is the Decoy
    - Run against fake-indexeddb + jsdom + @testing-library/react
  - [ ] 11.2 Write `tests/properties/noNetworkRuntime.test.ts`
    - **Property 16: Runtime no-network** (Validates: Requirements 7.1, 7.2 runtime aspect) — failing `fetch`/`WebSocket`/`sendBeacon` stubs, randomized action sequences, zero calls
  - [ ] 11.3 Write `tests/fixtures/jsdomNetwork.ts`
    - Stub installation/counting for `fetch`, `WebSocket`, `navigator.sendBeacon`
    - _Requirements: 7.1_
  - [ ] 11.4 Write unit/example tests for the React layer
    - Unlock success flow; prompt cancel returns to decoy with no residual DOM (R6.3); tab title pinned in every mode (R6.5); Esc and triple-tap both trigger quickExit; import confirmation gate; empty-vault export; empty-string record fields
    - _Requirements: 6.1–6.6, 5.4_

- [ ] 12. Static no-network checks
  - [ ] 12.1 Write `tests/static/noNetwork.test.ts`
    - **S1** (Validates: Requirements 7.1, 7.3): source grep over all `.ts`/`.tsx` files under the package for `(fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|@import\s+url|https?://)`, excluding lines containing only an `http://www.w3.org/` namespace URI — zero matches
    - **S2** (Validates: Requirements 7.2): scan the production bundle output for remote resource URLs — zero matches
    - Runs in the normal Vitest pass
    - _Requirements: 7.1, 7.2, 7.3_

- [ ] 13. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 14. Final integration verification
  - [ ] 14.1 Verify the package builds and typechecks cleanly
    - Run the TypeScript build and Vitest suite for the whole package; confirm zero network-source matches, all 16 property tests at 100+ iterations, and the `./testing` subpath resolves
    - _Requirements: all_
  - [ ] 14.2 Confirm both ghost apps can import crypt-core
    - Smoke-check that `apps/witness` and `apps/cycle` resolve the package via the monorepo workspace without importing WebCrypto or IndexedDB directly
    - _Requirements: cross-cutting constraints 1, 2_

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP (none of the test tasks above are marked optional here because the property suite is the primary verification mechanism for this security-critical package; if speed is required, the property-test tasks 4.x, 6.1, 8.1, 9.3, 11.x can be dropped to unit coverage only at the user's explicit direction)
- Every property test file carries a `**Feature: crypt-core, Property {number}: {property text}**` comment per the design testing strategy
- Each task references specific requirements for traceability
- The reference tracker is registered and released explicitly by session code; the fixture counts calls, not WeakRef liveness
- All runtime code stays browser-only; Node APIs appear only in test files

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["3.1", "3.2"] },
    { "id": 3, "tasks": ["4.1", "4.2", "4.3"] },
    { "id": 4, "tasks": ["5.1", "5.2"] },
    { "id": 5, "tasks": ["6.1"] },
    { "id": 6, "tasks": ["7.1", "7.3"] },
    { "id": 7, "tasks": ["7.2", "7.4"] },
    { "id": 8, "tasks": ["8.1"] },
    { "id": 9, "tasks": ["9.1"] },
    { "id": 10, "tasks": ["9.2"] },
    { "id": 11, "tasks": ["9.3"] },
    { "id": 12, "tasks": ["10.1", "10.2", "10.3"] },
    { "id": 13, "tasks": ["10.4"] },
    { "id": 14, "tasks": ["11.1", "11.2", "11.3", "11.4"] },
    { "id": 15, "tasks": ["12.1"] },
    { "id": 16, "tasks": ["13"] },
    { "id": 17, "tasks": ["14.1", "14.2"] }
  ]
}
```
