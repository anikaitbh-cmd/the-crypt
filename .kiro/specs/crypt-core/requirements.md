# Requirements Document

## Introduction

crypt-core is the shared TypeScript package (`skeleton/packages/crypt-core`) that every ghost app (witness, cycle) imports. It provides passphrase-derived AES-GCM encryption, encrypted record storage in IndexedDB, a full-wipe ("exorcise") operation, encrypted vault export/import, and the two disguise React components (Disguise, QuickExit). All crypto runs in the browser via WebCrypto; the package makes zero network requests. Requirements are written in EARS form; each requirement carries named correctness properties intended for property-based testing with fast-check.

## Glossary

- **crypt-core**: The shared package at `skeleton/packages/crypt-core` that all ghost apps import. The only code allowed to touch WebCrypto and IndexedDB.
- **Vault**: The complete set of encrypted records stored in IndexedDB for one app, plus the salt and vault metadata.
- **Record**: A user-created item (e.g., an evidence entry, a cycle log). A JSON-serializable object supplied by the app to crypt-core.
- **Passphrase**: The user-chosen secret string from which the encryption key is derived. Never stored.
- **Key_Derivation**: The PBKDF2-SHA256 process (600,000 iterations, random 16-byte salt, WebCrypto) that derives an AES-GCM 256-bit key from the passphrase.
- **Salt**: The random 16-byte value generated per vault and stored unencrypted alongside the vault so the passphrase can re-derive the key.
- **Encryption**: AES-GCM (256-bit, 96-bit random IV per record, additional data binding the record id) performed before any write to IndexedDB.
- **Exorcise**: The wipe operation: deletes the IndexedDB database and the salt, and drops every reference to in-memory keys so nothing is recoverable.
- **Export_File**: A single binary file containing every record, encrypted with a key derived from the passphrase, suitable for transfer to another device.
- **Disguise**: The crypt-core React component that renders a per-app decoy interface until the app's secret gesture is performed.
- **QuickExit**: The crypt-core React component that listens for the Esc key or a triple-tap and returns the app to the decoy, clearing visible state and dropping the key from memory.
- **Decoy**: The cover app (calculator, weather) that is fully functional and always what a casual observer sees.
- **Fail_Closed**: The behavior that any failed cryptographic operation discards all partial results and returns a single generic error with no detail about which step failed.

## Requirements

### Requirement 1: Passphrase Key Derivation

**User Story:** As a ghost app user, I want my passphrase to derive a strong encryption key, so that my records are protected by a key that never exists on disk.

#### Acceptance Criteria

1. WHEN a passphrase is set or entered, THE Key_Derivation SHALL derive an AES-GCM 256-bit key from the passphrase using WebCrypto PBKDF2-SHA256 with 600,000 iterations.
2. WHEN a vault is first created, THE Key_Derivation SHALL generate a cryptographically random 16-byte salt and store the salt unencrypted alongside the vault in IndexedDB.
3. WHEN the same passphrase and salt are provided, THE Key_Derivation SHALL produce the same key on every derivation (determinism across sessions and devices).

#### Correctness Properties (fast-check)

- **P1.1 Key derivation determinism**: For all `(passphrase, salt)` pairs, a record encrypted under one `deriveKey(passphrase, salt)` derivation MUST decrypt under a second `deriveKey(passphrase, salt)` derivation.
- **P1.2 Key separation**: For all `passphrase` values, `deriveKey(passphrase, saltA)` fails to decrypt data encrypted under `deriveKey(passphrase, saltB)` for `saltA ≠ saltB`.
- **P1.3 Salt randomness**: For generated salts, the probability of collision across 10,000 generations is zero within the sample, and every salt is exactly 16 bytes.

### Requirement 2: No Plaintext at Rest

**User Story:** As a ghost app user, I want every record encrypted before it is stored, so that anyone reading IndexedDB sees only ciphertext.

#### Acceptance Criteria

1. WHEN a Record is written to IndexedDB, THE crypt-core SHALL encrypt the serialized Record with AES-GCM (256-bit key, random 96-bit IV, record id bound as additional data) before the write.
2. THE crypt-core SHALL store the IV alongside each ciphertext and store no plaintext Record, no plaintext record field, and no plaintext passphrase anywhere in IndexedDB.
3. WHEN a Record is read, THE crypt-core SHALL decrypt the ciphertext and return the deserialized Record to the calling app.
4. WHILE records exist in IndexedDB, THE crypt-core SHALL ensure that raw IndexedDB inspection of every object store contains no substring of any plaintext record's serialized content.

#### Correctness Properties (fast-check)

- **P2.1 Encrypt/decrypt round-trip**: For all Records `r`, `decrypt(encrypt(r, key), key)` returns a Record deep-equal to `r`. Generators produce records with varied sizes, Unicode, empty strings, and nested structures.
- **P2.2 Nothing in IndexedDB is plaintext**: For all Records `r`, after `put(r)`, each Record is generated with a random 24-character alphanumeric marker string embedded in a field. After `put(r)`, every IndexedDB value in every store is asserted to not contain the marker string. Verified by dumping the raw database and searching the serialized dump.
- **P2.3 IV uniqueness**: For all Records, encrypting the same Record `n` times produces `n` distinct IVs and `n` distinct ciphertexts (fresh IV per encryption; encrypt-then-store is idempotent at the record level, not the byte level).

### Requirement 3: Fail Closed on Wrong Passphrase

**User Story:** As a ghost app user, I want a wrong passphrase to unlock nothing, so that a guessed passphrase never exposes partial data or reveal what failed.

#### Acceptance Criteria

1. WHEN a passphrase is entered that does not match the vault, THE crypt-core SHALL fail closed: return a single generic unlock failure with no decrypted Record, no partial record list, and no per-record partial decryption.
2. IF decryption of any Record fails during unlock or read, THEN THE crypt-core SHALL discard all plaintext already decrypted in that operation and return the generic failure.
3. THE crypt-core SHALL return the same error type and the same error message for a wrong passphrase as for corrupted ciphertext, so the failure reveals no information about which step failed.
4. WHEN unlock fails, THE crypt-core SHALL keep the vault on disk unchanged (a failed attempt is not destructive).

#### Correctness Properties (fast-check)

- **P3.1 Wrong key never decrypts**: For all `(passphraseA, passphraseB)` with `passphraseA ≠ passphraseB`, `decrypt(ciphertext, deriveKey(passphraseB, salt))` throws a `VaultLockedError` and returns nothing (no partial record, no partial field). Generators include near-miss passphrases (case flips, whitespace, one-character edits).
- **P3.2 Uniform failure surface**: For all wrong passphrases and all corruption patterns (truncated, bit-flipped, appended ciphertexts), the thrown error is the same type with the same message (no error-message discrimination).
- **P3.3 No partial state on failure**: For all vaults of size ≥ 1, a failed unlock followed by `get(recordId)` returns a `VaultLockedError`, never plaintext.

### Requirement 4: Exorcise (Full Wipe)

**User Story:** As a ghost app user, I want one action to destroy everything, so that handing over or abandoning the device leaves nothing recoverable.

#### Acceptance Criteria

1. WHEN exorcise is invoked, THE crypt-core SHALL delete the entire IndexedDB database (all object stores, all records, all metadata) and the stored salt.
2. WHEN exorcise is invoked, THE crypt-core SHALL drop every reference to in-memory keys and every in-memory plaintext Record and set the vault state to `exorcised`.
3. AFTER exorcise completes, THE crypt-core SHALL expose no API that returns any Record, key, salt, or ciphertext from the deleted vault.
4. WHEN exorcise is invoked WHILE an export or import is in progress, THEN THE crypt-core SHALL abort the in-progress operation and complete the exorcise.

#### Correctness Properties (fast-check)

- **P4.1 After exorcise nothing is recoverable**: For all vault states (0, 1, many records; export in progress), after `exorcise()`: `indexedDB.databases()` no longer lists the vault database, the salt is absent from storage, every reference to keys is dropped, and every subsequent read throws `VaultExorcisedError`. Verified against a fake-indexeddb instance per run.
- **P4.2 Exorcise idempotence**: For all vault states, `exorcise(); exorcise()` behaves identically to a single `exorcise()` (no error, same end state).
- **P4.3 No exorcised data in memory**: For all vault states, after exorcise, crypt-core drops every reference to keys and plaintext records; the reference-tracker fixture (which counts explicit register/release calls, not WeakRef liveness) asserts zero outstanding registered-but-not-released references, because session code calls release for every key and plaintext record reference on exorcise.

### Requirement 5: Encrypted Vault Export and Import

**User Story:** As a ghost app user, I want to export my vault to a file and import it on another device, so that I can move my records with only my passphrase.

#### Acceptance Criteria

1. WHEN export is requested, THE crypt-core SHALL serialize every Record, encrypt the collection as one AES-GCM ciphertext under a key derived from the passphrase, and produce a single Export_File containing a format tag, the KDF parameters, the salt, the IV, and the ciphertext.
2. WHEN an Export_File and the correct passphrase are provided on a device with an empty or absent vault, THE crypt-core SHALL verify the KDF parameters, derive the key, decrypt the ciphertext, and import every Record so the resulting vault returns records identical to the source vault.
3. IF the passphrase supplied at import is wrong or the Export_File is corrupted, THEN THE crypt-core SHALL fail closed per Requirement 3 (generic failure, no partial import, destination vault unchanged).
4. WHILE an import would overwrite an existing vault with a different salt, THE crypt-core SHALL require explicit confirmation and, on confirmation, replace the existing vault atomically (old vault removed before or with the new one, never both plaintext at once).
5. THE Export_File format SHALL be self-describing (version tag and KDF parameters) so that future iterations can be raised compatibly.

#### Correctness Properties (fast-check)

- **P5.1 Export/import round-trip returns identical records**: For all vaults `V` (random record counts, contents, orderings), `import(export(V), passphrase)` on a fresh device yields a vault whose full record list is deep-equal (modulo stable sort by record id) to `V`'s. This is the parse/print round-trip property applied to the whole vault.
- **P5.2 Export contains no plaintext**: For all vaults, each record in the test vault is generated with the same random 24-character alphanumeric marker used in P2.2. The property asserts the marker never appears anywhere in the Export_File bytes. Substring matching is not used (a 4-char substring can collide with random ciphertext by chance; the 24-char marker effectively cannot).
- **P5.3 Corrupted export fails closed**: For all exports and all single-byte mutations of the ciphertext, import throws the generic failure and the destination vault remains unchanged (idempotence of the failed operation).
- **P5.4 Format self-description**: For all exports, the Export_File header parses and round-trips through `parseHeader(writeHeader(x)) == x` (round-trip property for the container format).

### Requirement 6: Disguise and QuickExit Components

**User Story:** As a ghost app user, I want the app to open as a believable decoy and exit to it instantly, so that casual observation and sudden seizure never reveal the real app.

#### Acceptance Criteria

1. WHEN an app using crypt-core starts, THE Disguise component SHALL render the app's fully functional Decoy (calculator, weather, etc.) as the default visible interface.
2. WHEN the app's configured secret gesture is performed on the Decoy, THE Disguise component SHALL prompt for the passphrase and reveal the real app only after a successful unlock per Requirements 1 and 3.
3. IF the passphrase entry is cancelled or fails, THEN THE Disguise component SHALL remain on the Decoy with no visible trace of the real app (no residual DOM, no real-app tab title, no history entry).
4. WHEN the Esc key is pressed or a triple-tap is registered WHILE the real app is visible, THE QuickExit component SHALL return to the Decoy and SHALL drop the in-memory key and clear all visible real-app state immediately.
5. WHILE the real app is visible, THE crypt-core SHALL keep the browser tab title matching the Decoy at all times.
6. WHEN the real app is exited via QuickExit, THE vault on disk SHALL remain encrypted and intact (QuickExit hides; exorcise destroys).
7. THE QuickExit component SHALL NOT count a tap toward the triple-tap WHEN the tap target is inside an interactive element (`button`, `a`, `input`, `select`, `textarea`, `label`, `[role=button]`, `[role=checkbox]`, `[role=radio]`, or `[contenteditable]`); taps on empty background SHALL still count, and the Esc key SHALL behave unchanged.

#### Correctness Properties (fast-check)

- **P6.1 QuickExit drops the key**: For all sequences of user actions ending in QuickExit, the in-memory key registry reports zero live keys and `get(recordId)` returns `VaultLockedError` (model-based: a state machine over actions `{unlock, get, put, quickExit, exorcise}` checked against a reference model).
- **P6.2 Decoy-first rendering**: For all render sequences, the first visible frame is the Decoy component and the real app's DOM is absent until a successful unlock (confluence: interleavings of Decoy interactions and gesture steps all end in the same state).
- **P6.3 QuickExit preserves the vault**: For all vaults, `put(r)` followed by `quickExit()` followed by unlock with the correct passphrase returns `r` (write persists across exit; contrast with exorcise, which destroys).
- **P6.4 Interactive taps never exit**: For all sequences of primary taps whose targets are interactive elements (or descendants of them), QuickExit never fires; for all three background taps within the 800 ms window, it always fires.

### Requirement 7: Zero Network Requests

**User Story:** As a ghost app user, I want crypt-core to never touch the network, so that no data or metadata ever leaves the device.

#### Acceptance Criteria

1. THE crypt-core SHALL make zero network requests: the package's runtime code SHALL contain no invocation of `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, or `navigator.sendBeacon`.
2. WHEN crypt-core is bundled, the produced bundle SHALL contain no remote resource URLs (no CDN scripts, no remote fonts, no external image sources).
3. THE Disguise component SHALL load all Decoy assets from the app bundle, not from any origin-external URL.

#### Correctness Properties (fast-check)

- **P7.1 No forbidden API usage**: A source-grep property: for all `.ts`/`.tsx` files under `skeleton/packages/crypt-core`, the pattern `(fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|@import\s+url|https?://)` matches zero occurrences, excluding lines that contain only an `http://www.w3.org/` namespace URI (SVG/XML boilerplate). Run as a deterministic check over the file list; representative static assertion, not randomized.
- **P7.2 Runtime no-network**: In a jsdom environment instrumented with failing `fetch`/`WebSocket`/`sendBeacon` stubs, a randomized action sequence (P6.1's generator) from unlock through exorcise triggers zero network calls.

## Cross-Cutting Constraints

1. THE crypt-core SHALL run only in browsers (WebCrypto, IndexedDB; no Node-specific APIs in runtime code).
2. THE crypt-core SHALL be usable by both `apps/witness` and `apps/cycle` without either app importing IndexedDB or WebCrypto directly.
3. WHILE any test runs, property-based tests SHALL use fast-check with records generated from arbitrary JSON-shaped values (nested objects, arrays, Unicode, empty strings, large payloads).

## Testing Strategy Summary

| Property | Requirement | fast-check generator basis |
|---|---|---|
| P1.1–P1.3 Key derivation determinism/separation/salt | R1 | arbitrary passphrases, fixed and generated salts |
| P2.1 Encrypt/decrypt round-trip | R2 | arbitrary Records (nested JSON) |
| P2.2 Nothing in IndexedDB is plaintext | R2 | arbitrary Records; raw DB dump |
| P2.3 IV uniqueness | R2 | repeated encryption of identical Records |
| P3.1 Wrong key never decrypts | R3 | passphrase pairs incl. near-miss edits |
| P3.2 Uniform failure surface | R3 | wrong passphrases × corrupted ciphertexts |
| P3.3 No partial state on failure | R3 | vaults of size ≥ 1 |
| P4.1–P4.3 After exorcise nothing is recoverable | R4 | vault states; fake-indexeddb |
| P5.1–P5.4 Export/import round-trip and corruption | R5 | arbitrary vaults; byte mutations |
| P6.1–P6.3 QuickExit/disguise state machine | R6 | action sequences |
| P7.1–P7.2 Zero network | R7 | action sequences; instrumented globals |
