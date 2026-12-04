# Design Document — Witness

## Overview

Witness is a ghost app at `apps/witness`: a tamper-evident, encrypted incident log disguised as a working calculator. It is a static Vite + React + TypeScript (strict) site built entirely on `@crypt/core`; it never touches IndexedDB or WebCrypto directly and never makes a network request.

The decoy is a real four-function calculator. Typing a Passcode (6+ decimal digits) on the calculator keys and pressing `=` is the unlock gesture. A successful `vault.unlock()` swaps the UI to the Log: a form for entries, a reverse-chronological entry list, an Integrity View, and settings (export, import, exorcise). Every entry is linked into a SHA-256 hash chain so later edits, mid-chain deletions, and reordering are detectable; the Integrity View re-verifies the chain and reports the first broken link.

This feature adds a `hashChain` module to `@crypt/core` (`computeEntryHash`, `verifyChain`, a `GENESIS_HASH` constant) because Witness must not call WebCrypto itself. It also adds `hasVault(dbName)`, a new `VaultHandle.verifyPassphrase(passphrase)` method, and one optional `Disguise` prop (all described below). Everything else in the design uses the existing `VaultHandle`, `Disguise`, `SessionProvider`, `QuickExit`, `exportVault`/`importVault`, and errors exactly as they exist today.

### Design decisions and rationale

- **"Setup complete" is a question crypt-core cannot answer today, so Witness answers it itself, outside the vault.** `VaultHandle.state` is always `'empty'` on page load (Requirement findings in requirements.md), and `unlock()` on a database with no salt silently creates a new vault. Calling `unlock()` to "check" would create a vault by accident. Requirement 3.1 asks crypt-core for a non-mutating existence check instead. The design adds `hasVault(dbName): Promise<boolean>` to crypt-core — it opens the database (if necessary) and reads the salt via the existing `storage.ts` `readSalt`, without deriving a key or touching the verifier. This is a second, narrow crypt-core change beyond the hash chain helper, used only to pick between the Setup Screen and the Calculator.
- **Unlock-from-calculator is a new entry point into `Disguise`, not a bypass of it.** Disguise's existing gesture → prompt → passphrase flow stays intact for any future app that wants it. Witness instead renders its own calculator as the `decoy` and drives `vault.unlock()` directly from the `=` key handler, then tells `Disguise` to switch to the real app without going through the `prompt` mode. This needs one small, backward-compatible addition to `DisguiseProps`: an optional imperative escape hatch (`onReady` callback handed to the decoy, or a controlled-mode prop) that lets the decoy itself request the `unlocked` transition after it has already called `vault.unlock()` successfully. Existing callers that do not pass the new prop see no behavior change. See "Disguise extension" below.
- **The app keeps its own sequence number; `VaultHandle.list()` sorts by record id, not creation order.** Each Entry stores an explicit `seq` field. The Log assigns `seq` as one more than the current maximum, and all ordering (display, chain verification) is done by sorting on `seq` after `list()`, never by relying on storage order.
- **A hash chain cannot prove the newest entry wasn't deleted.** Deleting the last entry removes the only record that would expose the gap. Requirement 6.8 asks the Integrity View to say so; Requirement 9 asks for export as the independent backup that lets a user compare an earlier snapshot. The design treats export/import as the mitigation, not as a chain feature.
- **Passcode re-confirmation uses a new non-mutating `verifyPassphrase`, never `unlock`.** Calling `unlock()` on an already-unlocked vault with the correct passcode derives and registers a new key, overwrites `session.key`, and then `applyTransition('unlock')` throws `VaultLockedError` because `unlocked` is not an allowed from-state. The correct passcode would therefore read as wrong, and the registered key reference would leak. Exorcise needs to confirm the passcode on an unlocked vault, so crypt-core gains `verifyPassphrase(passphrase): Promise<boolean>` (Requirement 14). It derives a key from the stored salt, tries to decrypt the stored verifier, discards the key without registering it, never changes `state` or `session.key`, and never writes. See "Exorcise confirmation" below.
- **Export ships independently of import.** Requirement 9.9's round-trip property needs both sides, but the two are separable UI actions against two separate crypt-core functions (`exportVault`, `importVault`) with no shared app state. The Settings screen is composed from an `ExportPanel` and an `ImportPanel` that can be built, tested, and shipped on separate schedules; `ImportPanel` and the `importVault` call path are the pieces the later phase may defer. See "Settings and the export/import split" below.
- **Demo tampering writes through the same `vault.put` as a real edit.** Simulated tampering (Requirement 7) is implemented as "load the entry, change its description, keep its stored hash, `put` it back" — it reuses the normal write path rather than a separate backdoor, so there is exactly one piece of code that can rewrite a stored entry, and it is reachable only when `demo=1`.

## Architecture

Witness is a single-page app with one real state split across two disguise modes (`decoy`-as-calculator, `unlocked`-as-log), composed the same way every crypt-core app is composed: `Disguise` at the root, `SessionProvider` (nested automatically inside `Disguise`) supplying the `VaultHandle` to the Log subtree, `QuickExit` mounted automatically by `Disguise` whenever the Log is shown.

```mermaid
flowchart TD
    subgraph app [apps/witness]
        Boot[Boot: hasVault check] --> Setup[Setup Screen]
        Boot --> Dis[Disguise root]
        Setup -->|unlock creates vault| Dis
        Dis --> Calc[Calculator decoy]
        Calc -->|digits + '=' , unlock succeeds| Log[Log real app]
        Log --> Form[Entry Form]
        Log --> List[Entry List]
        Log --> Integrity[Integrity View]
        Log --> Settings[Settings: Export / Import / Exorcise]
    end
    subgraph core [imported from @crypt/core]
        VH[VaultHandle]
        HC[hashChain: computeEntryHash, verifyChain, GENESIS_HASH]
        HV[hasVault]
        VP[VaultHandle.verifyPassphrase]
        EX[exportVault / importVault]
        DIS[Disguise / SessionProvider / QuickExit]
    end

    Boot --> HV
    Calc --> VH
    Form --> VH
    List --> VH
    Integrity --> VH
    Integrity --> HC
    Settings --> EX
    Settings --> VH
    Settings --> VP
    Dis --> DIS
```

### Top-level control flow

1. **Boot.** `apps/witness/src/main.tsx` creates one `VaultHandle` via `openVault('witness-vault')` and calls the new `hasVault('witness-vault')`. While that promise is pending, Witness renders the Calculator shell with disabled keys (still titled "Calculator", still inside `Disguise`, so a glance never shows a loading screen that doesn't look like a calculator). When it resolves: `false` → render `Disguise` with `decoy` = `<SetupScreen>`; `true` → render `Disguise` with `decoy` = `<Calculator>`.
2. **Setup.** `SetupScreen` collects and confirms the Passcode (Requirement 2), calls `vault.unlock(passcode)` (first call on an `'empty'` vault — this is the one intentional vault-creating call in the app), records `localStorage['witness-setup-complete'] = '1'` only after `unlock` resolves, and then signals `Disguise` to show the Calculator decoy on the next render (it does this by changing which node Witness passes as `decoy`, not by faking a gesture).
3. **Calculator / unlock attempt.** The Calculator is a controlled component owning its own digit-buffer state. On `=`: if the buffer is operator-free, digits-only, and has length ≥ 6 (Requirement 3.3, 3.10), it calls `vault.unlock(buffer)` before evaluating arithmetic. Success → call the new `Disguise` escape hatch to move to `unlocked`. Failure (`VaultLockedError`) → fall through to ordinary arithmetic display, no visible difference, no delay beyond the `await`. Any other buffer content (has an operator, decimal point, or <6 digits) always evaluates as ordinary arithmetic and never calls `unlock`.
4. **Log.** Rendered as `realApp` inside `Disguise`; receives the vault through `useVault()` (via the `SessionProvider` `Disguise` already wraps itself in). Owns Entry Form, Entry List, Integrity View, Settings. `QuickExit` is mounted by `Disguise` automatically whenever `realApp` is shown, so Esc / triple-tap always works without Witness wiring it itself.
5. **Quick Exit.** Handled entirely inside `Disguise`/`QuickExit` as already implemented: `vault.lock()` then back to `decoy` (the Calculator). Witness's only obligation is that none of the Log's own state (form drafts, loaded entries, Integrity View result) survives this transition — satisfied because the Log subtree unmounts when `Disguise` leaves `unlocked`, and React unmount drops all of that state for free.
6. **Exorcise.** `Settings` confirms the Passcode against the live vault with `vault.verifyPassphrase(passcode)` (see "Exorcise confirmation" below), and only on `true` calls `vault.exorcise()`, clears `localStorage['witness-setup-complete']`, and creates a *new* `VaultHandle` via `openVault('witness-vault')` (the old handle is permanently `exorcised`), then swaps `Disguise`'s `decoy` back to `SetupScreen`.

### Disguise extension

`DisguiseProps` gains one new optional prop:

```ts
export interface DisguiseProps {
  decoy: ReactNode;
  decoyTitle: string;
  gesture: GestureConfig;
  realApp: ReactNode;
  vault: VaultHandle;
  /** NEW, optional. When provided, the decoy may call this after it has
   *  already unlocked the vault itself, to move straight to `unlocked`
   *  without going through the gesture/prompt flow. Omitting it preserves
   *  every existing caller's behavior exactly. */
  onExternalUnlock?: (register: (requestUnlockedMode: () => void) => void) => void;
}
```

`Disguise` calls `onExternalUnlock` once, on mount, handing the decoy a `requestUnlockedMode` callback (via a ref-registration callback rather than a prop the decoy must forward, so the Calculator's own prop surface stays about calculator buttons, not about Disguise internals). Calling it sets `mode` to `'unlocked'` exactly like a successful `submit` in the existing prompt flow — same effect, same cleanup, same `QuickExit` mounting. Existing callers that never pass `onExternalUnlock` are unaffected: the registration call simply never happens. This keeps `Disguise`'s existing gesture/prompt path completely intact (Requirement 3.8) and is the only crypt-core API shape change needed for Requirement 3.

### Settings and the export/import split

`Settings` is composed of three independent panels, each owning its own form state and talking to exactly one crypt-core function:

- `ExportPanel` — passphrase input, calls `exportVault(handle, passphrase)`, triggers a browser download of the returned bytes under a neutral filename. No dependency on `ImportPanel`.
- `ImportPanel` — file input + passphrase input, calls `importVault(dbName, bytes, passphrase, opts)`, handles `VaultLockedError` and `ImportConflictError`, and on success replaces the app's live `VaultHandle` with the one `importVault` returns and re-unlocks it. No dependency on `ExportPanel`.
- `ExorcisePanel` — passcode confirmation, calls `vault.exorcise()`.

Because `ExportPanel` and `ImportPanel` share no component state and the Settings screen renders them side by side, `ImportPanel` (and therefore Requirement 9.4–9.8) can be omitted from an initial build without touching `ExportPanel`, the Entry Form, the Entry List, or the Integrity View. The later task to add `ImportPanel` only needs `dbName`, a way to replace the app's current `VaultHandle` reference (a single `useState` at the Witness root, already needed for the exorcise-then-new-handle step above), and a way to flip `localStorage['witness-setup-complete']` to `'1'` if it was unset (Requirement 9.8).

## Components and Interfaces

### Package layout

```
apps/witness/
  index.html                   # CSP meta tag (production), title "Calculator"
  vite.config.ts                # base: "./", build.outDir: "apps/witness/dist"
  package.json                  # depends on @crypt/core
  src/
    main.tsx                    # boot: openVault, hasVault, render root
    App.tsx                     # owns VaultHandle ref, setup-complete flag, renders Disguise
    calculator/
      Calculator.tsx            # decoy; digit buffer, display, keypad, unlock attempt on '='
      calculatorEngine.ts        # pure arithmetic eval over the digit-buffer/operator model
      PasscodeGate.ts            # pure helper: given buffer string, decide "attempt unlock" vs "evaluate"
    setup/
      SetupScreen.tsx            # first-run passcode entry + confirmation
      passcodeRules.ts           # pure validation: length >= 6, digits only, confirmation match
    log/
      Log.tsx                    # realApp root; composes Form, List, Integrity, Settings nav
      EntryForm.tsx               # timestamp/description/location inputs, submit handling
      EntryList.tsx               # newest-first list by seq
      entryStore.ts               # put/list helpers over VaultHandle + hash-chain linking
      entryTypes.ts                # Entry / EntryContent types shared across log/*
    integrity/
      IntegrityView.tsx           # loads entries, calls verifyChain, renders result + live region
      simulateTamper.ts           # demo-only: rewrite one non-newest entry's description
    settings/
      Settings.tsx                 # nav + composes the three panels
      ExportPanel.tsx
      ImportPanel.tsx
      ExorcisePanel.tsx
    app.css                       # shared styles: focus rings, contrast, touch targets, reduced motion
  tests/
    unit/                         # calculatorEngine, passcodeRules, entryStore examples
    properties/                   # fast-check: PasscodeGate, entryStore ordering, round-trip w/ hashChain
    a11y/                         # axe-core against Calculator, Log, IntegrityView
    e2e/                          # Playwright: zero-network, cold-open decoy, title invariants

skeleton/packages/crypt-core/
  src/
    hashChain.ts                  # NEW: computeEntryHash, verifyChain, GENESIS_HASH
    vault.ts                       # existing; add hasVault(dbName) alongside openVault
    index.ts                       # export hashChain + hasVault from the barrel
  tests/properties/hashChain.test.ts   # NEW: fast-check properties for Requirement 5.7-5.12
  tests/properties/verifyPassphrase.test.ts   # NEW: fast-check properties for Requirement 14.9-14.11
```

`vault.ts` also gains the `verifyPassphrase` method on the object returned by `openVault`, and the `VaultHandle` interface gains its signature.

### New crypt-core API surface

```ts
// hashChain.ts
export interface EntryContent {
  seq: number;
  timestamp: string;     // ISO 8601
  description: string;
  location: string;      // '' when no location note
}

/** Fixed previous-hash value for the Entry at index 0. */
export const GENESIS_HASH: string;   // 64 lowercase hex chars, e.g. '0'.repeat(64)

/** SHA-256(canonicalEncode(content, previousHash)) as lowercase hex. */
export async function computeEntryHash(
  content: EntryContent,
  previousHash: string,
): Promise<string>;

/** An Entry as stored and as handed to verifyChain: EntryContent + its own stored hash. */
export type ChainEntry = EntryContent & { hash: string };

/**
 * Index (0-based) of the first Entry whose stored hash does not match
 * computeEntryHash(entry content, previous entry's stored hash) — using
 * GENESIS_HASH as the previous hash for index 0 — or null if every entry
 * matches.
 */
export async function verifyChain(entries: ChainEntry[]): Promise<number | null>;

// vault.ts (addition)
/**
 * Report whether a vault database with stored salt exists for `dbName`,
 * without creating a database and without deriving a key or touching the
 * verifier. Opens the database only to read; never writes.
 */
export async function hasVault(dbName: string): Promise<boolean>;

// vault.ts (addition to the VaultHandle interface)
interface VaultHandle {
  // ...existing members unchanged...

  /**
   * Check a passphrase against the stored salt and verifier without
   * changing the session.
   *
   * - Reads the stored salt, derives a key with the vault's PBKDF2 iteration
   *   count, and tries to decrypt the stored verifier.
   * - Resolves true only if the verifier decrypts to the expected plaintext.
   * - Resolves false on a wrong passphrase, a missing salt or verifier
   *   (including a database that does not exist; no vault is created), or any
   *   derivation or decryption failure.
   * - Throws VaultExorcisedError if the handle is exorcised when called or
   *   becomes exorcised before it resolves.
   * - Never changes `state` or `session.key`, never registers the derived key
   *   or any plaintext with the reference tracker (the derived key is dropped
   *   before resolving), and never writes to the salt, verifier, or record
   *   stores. Valid in every state except `exorcised`.
   */
  verifyPassphrase(passphrase: string): Promise<boolean>;
}
```

`verifyPassphrase` reuses the same salt read and key-derivation helpers that `unlock` uses internally, but shares none of `unlock`'s session bookkeeping: it does not call `applyTransition`, does not assign `session.key`, and does not call the reference tracker's register function. The "missing vault returns false" case relies on the read-only salt lookup used by `hasVault`; it must not fall into `unlock`'s create-on-missing-salt branch. The exorcised check runs once on entry and again after the async derivation and decryption steps, so a wipe that lands mid-call throws instead of resolving `true` or `false` against a deleted database.

`computeEntryHash` is `async` (it calls `crypto.subtle.digest`) even though it has no other side effects, matching the rest of crypt-core's crypto-layer functions. The canonical encoding is a fixed-field-order JSON string — `JSON.stringify` over an object literal with keys listed in a constant order (`seq`, `timestamp`, `description`, `location`, `previousHash`) — which guarantees two different `(content, previousHash)` pairs that differ in any field produce different encoded bytes (Requirement 5.2), because `JSON.stringify` on a fixed key order is injective over the set of values each field can hold (strings, which may contain any Unicode text including empty strings, and numbers).

`hasVault` reuses `storage.ts`'s existing `openDb` and `readSalt` — both already exported from `storage.ts` (not from the public barrel) — exactly as `vault.ts`'s own `unlock` does internally, so there is no new IndexedDB code path, only a new narrow read-only entry point exposed through `vault.ts` and re-exported from `index.ts`.

### Witness-side types and helpers

```ts
// log/entryTypes.ts
export interface Entry {
  id: string;            // VaultHandle record id (crypto.randomUUID, assigned by put)
  seq: number;
  timestamp: string;      // ISO 8601
  description: string;
  location: string;
  hash: string;           // computeEntryHash(entryContentOf(this), previous entry's hash)
}

export function entryContentOf(entry: Entry): EntryContent; // picks seq/timestamp/description/location

// log/entryStore.ts
export async function loadEntriesOrdered(vault: VaultHandle): Promise<Entry[]>; // list() then sort by seq
export async function nextSeq(vault: VaultHandle): Promise<number>;             // max(seq) + 1, or 1
export async function appendEntry(
  vault: VaultHandle,
  draft: { timestamp: string; description: string; location: string },
): Promise<Entry>; // computes seq, previous hash (GENESIS_HASH if seq===1), hash, then vault.put

// calculator/PasscodeGate.ts
export type CalculatorIntent =
  | { kind: 'evaluate' }
  | { kind: 'attemptUnlock'; passcode: string };

/** Pure: given the raw display buffer at the moment '=' is pressed, decide
 *  whether to attempt an unlock (digits-only, length >= 6) or just evaluate
 *  (Requirements 3.3, 3.6, 3.10). */
export function classifyEqualsPress(buffer: string): CalculatorIntent;

// setup/passcodeRules.ts
export type PasscodeIssue = 'too-short' | 'non-digit' | 'mismatch' | null;
export function validatePasscode(passcode: string, confirmation: string): PasscodeIssue;

// integrity/simulateTamper.ts
/** Demo-only. Loads entries, rewrites the description of a non-newest entry
 *  (by seq) leaving its stored hash untouched, writes it back via vault.put,
 *  and returns the tampered entry's seq. Throws if fewer than 2 entries. */
export async function simulateTampering(vault: VaultHandle): Promise<number>;
```

`loadEntriesOrdered` is the single place that turns `VaultHandle.list()`'s id-sorted output into the app's `seq`-sorted order; `EntryList` and `IntegrityView` both call it so the two can never disagree about ordering (Requirement 6.6's "missing or duplicated sequence number" handling also lives here: a gap or duplicate in `seq` is detected by comparing the sorted sequence to `1..n` before handing the list to `verifyChain`, and the first index at or after the irregularity is reported the same way a hash mismatch is).

### Exorcise confirmation

Requirement 10.4 requires rejecting a wrong Passcode without changing vault state, and Requirement 10.8 forbids using `unlock` for the check. `unlock` is unsafe here: on an already-unlocked vault it derives and registers a key and overwrites `session.key`, then `applyTransition('unlock')` throws `VaultLockedError` because `unlocked` is not a valid from-state. The correct Passcode would read as wrong, and the registered key reference would leak.

`ExorcisePanel` therefore calls `vault.verifyPassphrase(passcode)` (Requirement 14):

- `true`: the panel immediately calls `vault.exorcise()`, then continues with the reset sequence in "Top-level control flow" step 6.
- `false`: the panel shows "Passcode is wrong". `exorcise` is not called, and the vault state, `session.key`, and stored data are unchanged (Requirement 10.4).
- Throws `VaultExorcisedError` (the handle was already exorcised, or became exorcised during the call): the panel discards the exhausted `VaultHandle`, creates a new one with `openVault('witness-vault')`, clears `localStorage['witness-setup-complete']`, and displays the Setup Screen (Requirement 10.9).
- Cancel: the panel returns to Settings without calling either method (Requirement 10.6).

`ExorcisePanel` never calls `vault.unlock`.

## Data Models

### Entry (app-level, what the Log and Integrity View work with)

```ts
interface Entry {
  id: string;        // VaultHandle record id
  seq: number;        // 1, 2, 3, ... — assigned by appendEntry, never reused
  timestamp: string;  // ISO 8601, user-editable at entry time
  description: string;
  location: string;   // '' allowed
  hash: string;        // computeEntryHash(entryContentOf(entry), previous entry's hash | GENESIS_HASH)
}
```

Each `Entry` is one `VaultHandle` record: `vault.put(entry)` encrypts the whole object (including `hash`) as one `StoredRecord`. crypt-core never sees the hash chain semantics — it is opaque JSON to `put`/`get`/`list`, exactly like every other app's records.

### Setup-complete flag

```
localStorage['witness-setup-complete'] = '1'   // present and equal to '1' <=> setup is complete
```

Stored outside the vault (it must be readable before any vault exists) and is the only piece of Witness state that lives in `localStorage` rather than the vault; it carries no incident data, only a boolean. `hasVault(dbName)` is the independent, authoritative check Requirement 3.1 asks for for the Setup-vs-Calculator decision at boot; the `localStorage` flag is written only immediately after a successful `unlock()` during setup and read as a fast, synchronous optimization — if the two ever disagree (e.g. a cleared `localStorage` with a vault still on disk), `hasVault` is treated as authoritative (Boot step 1 above awaits `hasVault`, not the flag), and the flag is strictly an app concern, never read or written by crypt-core.

### Export file naming

No metadata, no new container field: `ExportPanel` names the downloaded file `backup-<ISO-date>.bin` (a neutral name with no app identifier, per Requirement 9.3), independent of anything `exportVault` returns.

### Demo mode

```
Demo_Mode active  <=>  new URL(window.location.href).searchParams.get('demo') === '1'
```

Read once at `App.tsx` mount into a plain boolean passed down as a prop; not stored anywhere, not persisted, re-evaluated only on a fresh page load.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

**Property reflection.** Several prework items point at the same underlying behavior and are consolidated here rather than tested twice:

- 3.3, 3.6, and 3.10 are all branches of one classification function (`classifyEqualsPress`); they become a single property with two sub-clauses (digits-only-and-long-enough vs. everything else).
- 4.3, 4.6, 4.7, and 6.1 all describe the single `appendEntry` operation (assign `seq`, substitute `''` for an absent location, link the hash to the previous stored hash or `GENESIS_HASH`); they become one property asserting all three facts about the result of one append.
- 7.3 and 7.4 describe `simulateTampering` and its detectable effect on the same operation; they become one property.
- 2.3 and 2.5 are the two sides of the same digit-count/character-class gate; combined with 2.4 (confirmation mismatch) into one passcode-validation property with disjoint outcome cases.
- 14.9 and 14.10 are kept as two properties (true for the creating passphrase, false for any other) because they have opposite outcomes, but both assert the same state/key invariance. 14.11 (tracker unchanged) is asserted inside both, over `unlocked` and `locked` states, instead of as a third separate property. The missing-vault case (14.4) is a separate property because it is about the database, not the passphrase.
- 5.2 (canonical encoding injectivity) is subsumed by 5.8 (changing any content field changes the computed hash, which is what injectivity is for) and is not given a separate property.

### Property 1: Passcode validation partitions correctly

*For any* candidate passcode string and confirmation string, `validatePasscode` returns `'too-short'` if the candidate has fewer than 6 characters, `'non-digit'` if it has 6 or more characters but contains a character outside `0`-`9`, `'mismatch'` if it is a valid 6+-digit string but differs from the confirmation, and `null` if it is a valid 6+-digit string equal to the confirmation.

**Validates: Requirements 2.3, 2.4, 2.5**

### Property 2: Calculator equals-press classification

*For any* display buffer string, `classifyEqualsPress` returns `{ kind: 'attemptUnlock', passcode: buffer }` if and only if the buffer is non-empty, contains only the characters `0`-`9`, and has length at least 6; for every other buffer (containing an operator, a decimal point, or fewer than 6 digits) it returns `{ kind: 'evaluate' }`.

**Validates: Requirements 3.3, 3.6, 3.10**

### Property 3: Arithmetic evaluation is correct for valid expressions

*For all* arithmetic expressions built from digits, a decimal point, and the operators `+`, `-`, `×`, `÷` that have a well-defined mathematical result, evaluating the expression through the calculator engine produces that result; for expressions whose result is undefined (such as division by zero), the engine produces the `"Error"` result.

**Validates: Requirements 1.3, 1.4**

### Property 4: Clear always returns to the same reset state

*For any* calculator state (buffer, operator, result, or error display), activating the clear key produces the fixed state where the displayed expression and result are both `"0"`.

**Validates: Requirements 1.5**

### Property 5: Appending an entry assigns sequence, hash, and location correctly

*For any* sequence of prior entries already appended (possibly empty) and any next draft `{ timestamp, description, location? }`, calling `appendEntry` stores a new Entry whose `seq` is one greater than the maximum `seq` among the prior entries (or `1` if there were none), whose `location` is the draft's location or `''` if the draft omitted it, and whose `hash` equals `computeEntryHash` of that Entry's content and the previous entry's stored hash (or `GENESIS_HASH` when `seq` is `1`).

**Validates: Requirements 4.3, 4.6, 4.7, 6.1**

### Property 6: Whitespace-only descriptions are rejected

*For any* string composed entirely of whitespace characters (including the empty string), submitting the entry form with that string as the description is rejected and no Entry is appended; for any string containing at least one non-whitespace character, the description check passes.

**Validates: Requirements 4.4**

### Property 7: Invalid timestamps are rejected

*For any* string that does not parse as a valid date and time, submitting the entry form with that string as the timestamp is rejected and no Entry is appended; for any string that does parse as a valid date and time, the timestamp check passes.

**Validates: Requirements 4.5**

### Property 8: Entries list newest-first and preserve their fields

*For any* set of Entries with distinct `seq` values, `loadEntriesOrdered` returns them ordered by strictly decreasing `seq`, and each returned Entry's `timestamp`, `description`, and `location` are exactly the values that were stored for it.

**Validates: Requirements 4.8**

### Property 9: hasVault reports existence without side effects

*For any* database name that currently has no stored salt, `hasVault` returns `false` and leaves the database with no salt and no verifier afterward; for any database name that currently has a stored salt, `hasVault` returns `true` and leaves the stored salt and verifier byte-for-byte unchanged.

**Validates: Requirements 3.1**

### Property 10: Untouched hash chains verify as intact

*For all* chains built by calling `computeEntryHash` in order starting from `GENESIS_HASH`, `verifyChain` returns `null`.

**Validates: Requirements 5.7**

### Property 11: Modifying content changes the detected index

*For all* valid chains and every index `i`, changing any single field of the Entry_Content at index `i` makes `verifyChain` return `i`.

**Validates: Requirements 5.8**

### Property 12: Removing a non-last entry is detected at its position

*For all* valid chains of at least 2 Entries and every index `i` other than the last, removing the Entry at index `i` makes `verifyChain` return `i`.

**Validates: Requirements 5.9**

### Property 13: Swapping two entries is detected at the earlier position

*For all* valid chains of distinct Entries and every pair of indices `i < j`, swapping the Entries at `i` and `j` makes `verifyChain` return `i`.

**Validates: Requirements 5.10**

### Property 14: Replacing a stored hash is detected at that index

*For all* valid chains and every index `i`, replacing only the stored hash at index `i` with a different value makes `verifyChain` return `i`.

**Validates: Requirements 5.11**

### Property 15: computeEntryHash is deterministic

*For all* Entry_Content and previous-hash inputs, calling `computeEntryHash` twice with equal arguments returns equal results.

**Validates: Requirements 5.12**

### Property 16: Sequence gaps and duplicates are reported at the first irregularity

*For any* list of Entries whose `seq` values are not exactly `1..n` with no gaps or duplicates, the Integrity View reports as broken the first Entry at or after the earliest position where the sequence departs from `1..n`; for any list whose `seq` values are exactly `1..n`, this check reports nothing and defers to `verifyChain`.

**Validates: Requirements 6.6**

### Property 17: Simulated tampering changes one entry and is detected there

*For any* valid chain of at least 2 Entries, `simulateTampering` changes the stored description of some Entry that is not the newest, leaves that Entry's stored hash unchanged, and afterward `verifyChain` on the resulting chain returns the index of that changed Entry.

**Validates: Requirements 7.3, 7.4**

### Property 18: Demo Mode is active only for demo=1

*For any* URL query string, Demo_Mode is active if and only if the `demo` parameter is present with the exact value `1`; every other value, casing, or absence of the parameter leaves Demo_Mode inactive.

**Validates: Requirements 7.6**

### Property 19: Export then import round-trips a valid chain

*For all* Vaults containing a Hash_Chain for which `verifyChain` returns `null`, calling `exportVault` and then `importVault` (with the same passphrase, on an empty destination) produces a Vault whose Entries, loaded and ordered by `seq`, again make `verifyChain` return `null`.

**Validates: Requirements 9.9**

### Property 20: verifyPassphrase accepts the creating passphrase without side effects

*For any* passphrase used to create a vault, and for a vault in either the `unlocked` or `locked` state, `verifyPassphrase(passphrase)` resolves `true`, `state` and `session.key` are identical before and after the call, the reference tracker holds the same set of live references before and after, and the stored salt, verifier, and records are byte-for-byte unchanged.

**Validates: Requirements 14.2, 14.3, 14.6, 14.7, 14.8, 14.9, 14.11**

### Property 21: verifyPassphrase rejects any other passphrase without side effects

*For any* passphrase different from the one used to create the vault (including the empty string and non-ASCII text), and for a vault in either the `unlocked` or `locked` state, `verifyPassphrase(passphrase)` resolves `false`, `state` and `session.key` are identical before and after the call, the reference tracker holds the same set of live references before and after, and the stored salt, verifier, and records are byte-for-byte unchanged.

**Validates: Requirements 14.2, 14.4, 14.6, 14.7, 14.8, 14.10, 14.11**

### Property 22: verifyPassphrase on a missing vault returns false and creates nothing

*For any* passphrase and any database name with no stored salt or verifier, `verifyPassphrase` resolves `false`, and afterward the database still has no salt and no verifier (no vault was created) and the handle's `state` is unchanged.

**Validates: Requirements 14.4, 14.8**

## Error Handling

Witness introduces no new error types; it consumes the existing crypt-core taxonomy and maps each one to a specific, generic-sounding UI message so that no message ever reveals *why* a step failed (the same anti-oracle principle crypt-core's own single `VaultLockedError` already enforces):

| Source | Error | Witness response |
|---|---|---|
| Calculator unlock attempt (`vault.unlock` from `=`) | `VaultLockedError` | Caught and discarded; Calculator falls through to displaying the ordinary arithmetic result of the digit buffer. No text, no delay beyond the `await`, no layout change (Requirement 3.5). |
| Calculator unlock attempt | any other throw | Treated identically to `VaultLockedError` — fall through to ordinary evaluation. The unlock attempt must never surface a visible error state on the decoy. |
| Setup Screen validation | `validatePasscode` returns non-`null` | Rejection message text matching the specific issue (`'too-short'`, `'non-digit'`, `'mismatch'`), vault untouched, `unlock` not called (Requirement 2.3, 2.4). |
| Entry Form submission | description whitespace-only / timestamp invalid | Rejection message text identifying which field failed (Requirement 4.4, 4.5); `vault.put` not called. |
| Entry Form submission | `vault.put` throws (`VaultLockedError`, `VaultExorcisedError`, or any other error) | Form values are kept exactly as entered, a "the entry was not saved" message is shown, no form reset (Requirement 4.10). A `VaultExorcisedError` here indicates the vault was wiped from another tab/trigger mid-session; Witness treats it the same as any other save failure at the form level, without a special message that would reveal vault internals. |
| Integrity View | `vault.list()` throws | Treated as "Chain intact" is not shown; instead the same "entry was not saved"-style generic failure text is shown with no further detail, and the Integrity View offers to retry. This is a presentation choice, not a new crypt-core error path. |
| Export | `exportVault` throws (`VaultLockedError`, `VaultExorcisedError`) | "Export failed" message; no partial file is offered for download (the function either returns complete bytes or throws, per its own contract). |
| Import | `importVault` throws `VaultLockedError` | "The file could not be opened" message; existing Vault and its live `VaultHandle` are left exactly as they were (Requirement 9.5). |
| Import | `importVault` throws `ImportConflictError` | A confirmation prompt is shown; only if the user confirms is `importVault` called again with `confirmOverwrite: true` (Requirement 9.6). Declining leaves the existing Vault untouched. |
| Exorcise confirmation | `vault.verifyPassphrase(passcode)` resolves `false` | "Passcode is wrong" message; `vault.exorcise()` is not called, vault state, `session.key`, and stored data unchanged (Requirement 10.4). |
| Exorcise confirmation | `vault.verifyPassphrase(passcode)` throws `VaultExorcisedError` (already exorcised, or exorcised during the call) | Discard the exhausted `VaultHandle`, create a new one, clear the setup-complete flag, and display the Setup Screen (Requirement 10.9). |
| Exorcise | `vault.exorcise()` throws | Not expected per crypt-core's contract (`exorcise` is documented as not throwing in normal use beyond already-exorcised no-ops); if it ever does, Witness shows the same generic save-failure-style message rather than retrying automatically, so the user is never left believing data was wiped when it was not. |
| Any crypt-core call | `VaultExorcisedError` outside the exorcise flow itself | Treated as a signal to reset Witness to its boot sequence (re-check `hasVault`, likely false) rather than crashing the UI, since a handle can only reach this state after `exorcise()` completed. |

No Witness-level error message includes any detail that would let an observer distinguish *why* a vault operation failed (wrong passcode vs. corrupted data vs. no vault yet) beyond what the relevant requirement explicitly asks the UI to state — this mirrors the crypt-core design's "one generic error" rationale at the app layer.

## Testing Strategy

**Dual approach.** Unit/example tests cover specific scenarios, UI wiring, and error conditions; property tests (fast-check, the same library crypt-core already uses) cover the universal properties above across randomized input. Axe-core covers accessibility; Playwright covers the end-to-end, zero-network, and disguise-invariant requirements that cannot be expressed as pure-function properties.

**Property tests** (`apps/witness/tests/properties/*.test.ts` and `skeleton/packages/crypt-core/tests/properties/hashChain.test.ts`):

- Each of Properties 1–22 above is implemented as exactly one property-based test using fast-check, run at a minimum of 100 iterations.
- Each test file tags its test with a comment in the form **Feature: witness-app, Property {number}: {property text}**, matching the format crypt-core's own property tests already use.
- Generators needed: digit-string / mixed-character buffers (Properties 1, 2), arithmetic expression trees with a reference evaluator (Property 3), arbitrary calculator display states (Property 4), sequences of entry drafts including Unicode and empty-string descriptions/locations (Properties 5, 6, 7, 8), valid and tampered hash chains of varying length (Properties 9–17, reusing or extending crypt-core's existing chain/record generators), URL query strings (Property 18), and whole vaults with populated chains (Property 19).
- Properties 20–22 live in `skeleton/packages/crypt-core/tests/properties/verifyPassphrase.test.ts` and use the existing fake-indexeddb fixtures and `referenceTracker` test helper. Generators: arbitrary passphrases (including empty and non-ASCII) for a vault created with a separately generated passphrase, filtered with `fc.pre` or `!==` so "other" passphrases never equal the creating one; vault state chosen from `unlocked` and `locked`. Property 22 runs against a fresh database name.
- Properties 9–15 extend the existing crypt-core property suite (alongside the vault/export properties already in `skeleton/packages/crypt-core/tests/properties`) since `hashChain.ts` and `hasVault` live in that package; they are still counted and tagged against this feature's properties because they validate Requirement 5 and 3.1 as scoped by this design.
- Property 19 is an integration-flavored property (it drives real `exportVault`/`importVault` against fake-indexeddb, as the existing crypt-core export/import property tests already do) — acceptable here because the operation is still a pure round trip from the test's point of view and the cost of 100 iterations against fake-indexeddb is the same order of magnitude as crypt-core's existing export/import property tests.

**Unit/example tests** (`apps/witness/tests/unit/*.test.ts`):

- Setup Screen: valid passcode + matching confirmation creates the vault and marks setup complete (2.7); Setup Screen never renders once setup is complete (2.8, rendering-level).
- Entry Form: default timestamp is "now" and is editable (4.2); successful submission clears the form and resets the timestamp (4.9); a forced `vault.put` failure keeps the entered values and shows the not-saved message (4.10).
- Integrity View: renders "Chain intact" for a `null` result (6.4); renders the seq/timestamp/description and "first broken link" text for a non-null result (6.5).
- Demo controls: "Simulate tampering" button is present only when `demo=1` and disabled with a message below 2 entries (7.1, 7.2, 7.5); absent entirely otherwise.
- Export/Import panels: Export triggers `exportVault` and a download (9.2); Import wiring for `VaultLockedError` (9.5), `ImportConflictError` confirm-then-retry (9.6), success path including setup-complete and Setup-Screen-skip (9.7, 9.8) — these Import-side tests ship with `ImportPanel`, which may land after `ExportPanel` per the design note above.
- Quick Exit: triggering it while the Log holds loaded entries, a filled-in form, and an Integrity View result leaves no trace of any of them in the rendered Log or in component state (8.4); triggering it while a form field has focus does not persist the partial value (8.7).
- Exorcise: correct Passcode (`verifyPassphrase` resolves `true`) wipes and returns to Setup Screen (10.3); wrong Passcode (`false`) shows the message and leaves the vault unchanged (10.4); cancel leaves the vault unchanged and returns to Settings (10.6); after Exorcise no Entry/key reference/setup-complete record remains and a new `VaultHandle` exists (10.5); a spy asserts `ExorcisePanel` never calls `vault.unlock` (10.8); `verifyPassphrase` rejecting with `VaultExorcisedError` produces a new `VaultHandle` and the Setup Screen (10.9).
- `verifyPassphrase` (crypt-core, example tests in `tests/vault.test.ts` style): throws `VaultExorcisedError` when the handle is already exorcised (14.5); throws `VaultExorcisedError` when `exorcise()` completes while the call is in flight, using the existing `deferred` fixture to interleave the two (14.5); a regression example showing the correct passphrase on an `unlocked` vault resolves `true` where `unlock` would throw (motivating case for Requirement 14).

**Accessibility tests** (`apps/witness/tests/a11y/*.test.tsx`, axe-core):

- Zero violations on the Calculator, the Setup Screen, the Log (with at least one Entry present), and the Integrity View, in both its intact and broken-link states (Requirements 12.7, 12.8, 12.9).
- A live-region assertion that the Integrity View's result text changes announce via `aria-live` when the result changes from intact to broken or vice versa (Requirement 12.10).
- `prefers-reduced-motion: reduce` disables the transitions defined in `app.css` (Requirement 12.6), checked via a jsdom media-query mock.

**End-to-end tests** (`apps/witness/tests/e2e/*.spec.ts`, Playwright, against the built app):

- Zero network requests other than the origin's own static files across a full unlock-and-add-entry flow (Requirement 11.5).
- Cold open after setup shows the Calculator and none of: the word "Witness", Setup Screen text, or any Log element (Requirement 11.6).
- Document title is "Calculator" on the Calculator, the Setup Screen, the Log, and the Integrity View (Requirement 11.7, 1.6, 3.9, 10.7).

**Scope boundary for this design.** Every property and test above is written against the app-level helpers (`classifyEqualsPress`, `validatePasscode`, `entryStore`, `simulateTampering`) and the crypt-core additions (`hashChain.ts`, `hasVault`) in isolation from React rendering wherever the requirement is about logic rather than markup; UI composition, labeling, and visual behavior are covered by the unit, accessibility, and end-to-end tests instead, consistent with "PBT is not appropriate for UI rendering and layout."
