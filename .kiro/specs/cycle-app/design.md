# Design Document

## Overview

Cycle-app is a ghost app at `apps/cycle` that opens as a static weather decoy (`Weather_App`) and hides a daily flow/mood/symptom log (`Log_App`) behind a long-press-and-passphrase gesture. It is structured exactly like `apps/witness`: same Vite/TypeScript/Vitest/Playwright setup, same reliance on `@crypt/core` for every encrypted read or write, and the same `Disguise` / `QuickExit` composition.

Confirmed against the current `crypt-core` implementation (`skeleton/packages/crypt-core/src/vault.ts`, `put` at lines 434-445, `list` at lines 531-571):

```ts
async put(record: Record<string, unknown>): Promise<RecordId> {
  requireUnlocked(box);
  const key = box.session.key!;
  const id: RecordId =
    typeof record['id'] === 'string' && record['id'].length > 0
      ? record['id']
      : crypto.randomUUID();
  const recordWithId: Record<string, unknown> = { ...record, id };
  ...
  await putRecord(db, { id, iv: sealed.iv, ciphertext: sealed.ciphertext });
```

The record id is stored in plaintext in IndexedDB (`{ id, iv, ciphertext }`), so an id that encoded a date would reveal which days were logged without the Passphrase. Cycle_App therefore never chooses an id for a new record. It lets `put` assign its default random `crypto.randomUUID()` id, and keeps the date (`dateKey`) only inside the encrypted record content.

To keep exactly one Day_Record per date without a date-derived id, a save works as follows:

1. Call `vault.list()`, which returns every decrypted record, each carrying its `id`.
2. Find the record whose decrypted `dateKey` equals the date being saved.
3. If found, call `vault.put({ id: foundId, dateKey, flowLevel, moodRating, symptoms })`. `put` reuses the supplied id, so the existing record is overwritten.
4. If not found, call `vault.put({ dateKey, flowLevel, moodRating, symptoms })` with no `id` field, so `put` assigns a random Record_Id.

This is the mechanism behind Requirements 6.5-6.9 and Properties 1 and 21 below. No change to crypt-core is needed or permitted (Requirement 12.1).

## Architecture

```
apps/cycle/
  index.html                 # title "Weather", CSP injected at build time
  vite.config.ts             # copy of witness's config, base './', modulePreload.polyfill:false
  tsconfig.json               # copy of witness's strict config
  playwright.config.ts        # copy of witness's config, points at tests/e2e
  package.json                 # name "@crypt/cycle", same deps as witness, no additions
  src/
    main.tsx
    App.tsx                    # Disguise wiring, boot sequence, resetToBoot on exorcise
    vaultName.ts                # Neutral_Name constants (db name, storage keys)
    weather/
      Weather.tsx               # decoy: temperature display + 7-day forecast
      forecastData.ts           # static bundled forecast data + render-row helper
      revealGesture.ts           # press/hold timing logic (pointer + keyboard), 800ms threshold
      SearchField.tsx            # labelled input shown after Reveal_Gesture
    setup/
      SetupScreen.tsx            # passphrase + confirm + one-time explanation + ack checkbox
      passphraseRules.ts          # length >= 8, confirmation match, ack-required gate
    log/
      Log.tsx                     # Log_App root: MonthGrid + DayForm + Erase entry point
      dayRecordStore.ts            # list-and-match save, load-by-date, list-all wrappers
      dayRecordTypes.ts            # FlowLevel, MoodRating, DayRecord, DateKey helpers
      DayForm.tsx                   # date/flow/mood form, validation, confirmation message
      MonthGrid.tsx                  # calendar grid, markers, disabled future dates
      monthGridModel.ts               # pure calendar math (days-in-month, weekday offsets, nav)
      EraseControl.tsx                  # passphrase-gated exorcise flow
  tests/
    properties/   unit/   static/   a11y/   e2e/
```

This mirrors witness's `src/calculator`, `src/setup`, `src/log`, `src/settings` split (Requirement 12.2), keeping each file scoped to one responsibility (Requirement 12.3): calendar math, store access, and form/grid rendering are separate modules so the property tests in Requirement 13 can target pure functions directly.

## Components and Interfaces

### `App.tsx`

Same shape as witness's `App.tsx`: holds the `VaultHandle` in state (from `openVault(VAULT_DB_NAME)`), tracks `setupComplete` via `hasVault`, resets to boot on `VaultExorcisedError`, and renders:

```tsx
<Disguise
  decoy={decoy}                 // Weather (boot) | Weather (ready) | SetupScreen
  decoyTitle="Weather"
  gesture={SPARE_GESTURE}        // required prop; see "Gesture and unlock paths" below
  realApp={<Log vault={vault} onErased={handleErased} />}
  vault={vault}
  onExternalUnlock={onExternalUnlock}
/>
```

**Gesture and unlock paths (confirmed against `Disguise.tsx`).** `Disguise` requires the `gesture: GestureConfig` prop and uses it to open its own generic "Code" passphrase prompt; `onExternalUnlock?: (requestUnlockedMode: () => void) => void` is a separate, optional prop that `Disguise` calls once on mount. The two are not alternatives, so the app passes both:

- `SPARE_GESTURE` is declared in `App.tsx` exactly as in witness: `{ type: 'key-sequence', keys: ['F13','F14','F15','F16','F17','F18'] }`. Most keyboards cannot produce these keys, so it never fires by accident, and it is only a spare path. The primary unlock is the Weather `Search_Field`.
- `onExternalUnlock` stores `requestUnlockedMode` in a ref that `App.tsx` passes to `Weather`/`SearchField`. After `SearchField` has called `vault.unlock()` successfully, it calls the stored callback to enter `unlocked` mode.
- `Disguise` mounts `QuickExit` itself in `unlocked` mode (it calls `vault.lock()` and returns to the decoy). `App.tsx` must not mount a second `QuickExit`.
- The spare-gesture prompt is a second, working unlock path. On a wrong code it shows "Couldn't open", not the `No_Results_Message`. Requirement 2.6 covers only Search_Field submissions, so this is acceptable. The prompt is reachable only by the F13 to F18 sequence.

`Weather` itself implements the Reveal_Gesture (Temperature_Display long-press) and the `Search_Field`; on a correct-passphrase submission it calls `vault.unlock()` directly and then invokes the `requestUnlockedMode` callback captured via `onExternalUnlock`, exactly as witness's Calculator unlocks from its `=` key and signals `onUnlocked`.

### `weather/Weather.tsx` + `revealGesture.ts`

- Renders `Temperature_Display` and a 7-row forecast list from `forecastData.ts` (static, bundled, no network).
- `revealGesture.ts` exports a pure `isRevealed(holdMs: number): boolean` (`holdMs >= 800`) used by both a pointer-hold handler and a keydown-hold handler (Enter/Space), so Requirement 2.2/2.3/2.7 share one implementation and one property test.
- `SearchField` is unmounted until revealed; its submit handler:
  1. If no vault (`hasVault` false) → always render `No_Results_Message`, never start setup directly (setup is only reachable through a separate labelled link shown in the revealed state, Requirement 3.2).
  2. If vault exists → call `vault.verifyPassphrase(text)`; on `true`, call `vault.unlock(text)` then `requestUnlockedMode()`; on `false` (or no vault), render `No_Results_Message` with identical markup in both cases (Requirement 2.6).

### `setup/SetupScreen.tsx` + `passphraseRules.ts`

`passphraseRules.ts` exports a pure gate:

```ts
export function canCreateVault(input: {
  passphrase: string;
  confirmation: string;
  acknowledged: boolean;
}): boolean {
  return input.passphrase.length >= 8
    && input.confirmation === input.passphrase
    && input.acknowledged;
}
```

`SetupScreen` shows the one-time explanation and an acknowledgement checkbox, calls `canCreateVault`; only on `true` does it call `vault.unlock(passphrase)` (which creates the vault) then `vault.lock()` and `onComplete()`. On `false` it renders a text error and performs no vault write. A `localStorage` flag under a Neutral_Name records that setup finished, so the explanation never reappears (Requirement 3.9), with `hasVault` as the authoritative source on boot (same pattern as witness's `SETUP_COMPLETE_KEY`).

### `log/dayRecordTypes.ts`

```ts
export type FlowLevel = 'none' | 'light' | 'medium' | 'heavy';
export type MoodRating = 1 | 2 | 3 | 4 | 5;
export type DateKey = string; // YYYY-MM-DD

export const SYMPTOMS = ['cramps', 'headache', 'bloating', 'fatigue', 'acne', 'tender'] as const;
export type Symptom = (typeof SYMPTOMS)[number];

/** Content of a Day_Record. Encrypted inside the record; never used as the Record_Id. */
export interface DayRecord {
  dateKey: DateKey;
  flowLevel: FlowLevel;
  moodRating: MoodRating;
  symptoms: Symptom[]; // unique values, order not significant, may be empty; encrypted with the rest of the record
}

/** A Day_Record as returned by vault.list(): content plus the vault-assigned Record_Id. */
export type StoredDayRecord = DayRecord & { id: string };

export function isDateKey(value: string): boolean { /* YYYY-MM-DD shape + valid calendar date */ }
export function toDateKey(date: Date): DateKey { /* local-date formatting, no UTC shift */ }
```

### `log/dayRecordStore.ts`

Thin wrapper around the `VaultHandle` so Log.tsx and tests never touch `vault.put`/`vault.list` shapes directly:

```ts
export async function loadAllDayRecords(vault: VaultHandle): Promise<StoredDayRecord[]> {
  return (await vault.list()) as StoredDayRecord[];
}

/** Returns the record for a date by scanning vault.list(); undefined when none matches. */
export async function loadDayRecord(
  vault: VaultHandle,
  dateKey: DateKey,
): Promise<StoredDayRecord | undefined> {
  const all = await loadAllDayRecords(vault);
  return all.find((r) => r.dateKey === dateKey);
}

/** List-and-match save: update the existing record's id, else create with a random id. */
async function saveNow(vault: VaultHandle, record: DayRecord): Promise<void> {
  const existing = await loadDayRecord(vault, record.dateKey);
  if (existing !== undefined) {
    await vault.put({ ...record, id: existing.id }); // overwrite the same Record_Id
  } else {
    await vault.put({ ...record });                  // no id field: put() assigns a random Record_Id
  }
}

let queue: Promise<void> = Promise.resolve();
export function saveDayRecord(vault: VaultHandle, record: DayRecord): Promise<void> {
  const run = queue.then(() => saveNow(vault, record));
  queue = run.catch(() => undefined); // keep the chain alive after a failure
  return run;
}
```

Notes:

- `saveDayRecord` never passes an `id` derived from `dateKey`. The only `id` it ever supplies is one it just read back from `vault.list()`.
- Saves are serialized through a promise queue. Without it, two overlapping saves for the same new date could both find no match and create two records, breaking the one-record-per-date rule.
- If `vault.list()` ever returns more than one record for a date, `find` takes the first (lists are sorted by id, so the choice is deterministic). This cannot arise through `saveDayRecord`.
- `vault.list()` throws `VaultLockedError` or `VaultExorcisedError` if the vault is locked or erased. These propagate to the caller unchanged.
- This is the only place that calls `vault.put`/`vault.list` for Day_Records, satisfying Requirement 12.1 (no direct IndexedDB/WebCrypto access, everything goes through `VaultHandle`).

### `log/monthGridModel.ts`

Pure calendar math, independent of rendering:

```ts
export interface MonthCell {
  date: Date;
  dateKey: DateKey;
  weekdayColumn: number;   // 0-6
  disabled: boolean;        // true when date is after "today"
}

export function buildMonthGrid(year: number, month: number, today: Date): MonthCell[] { ... }
export function adjacentMonth(year: number, month: number, delta: 1 | -1): { year: number; month: number } { ... }
```

`buildMonthGrid` takes `today` as an explicit parameter (not `Date.now()` internally) so property tests can generate arbitrary "current dates" deterministically (Requirement 6.8/7.7).

### `log/MonthGrid.tsx` / `DayForm.tsx` / `EraseControl.tsx`

- `MonthGrid` renders one cell per `MonthCell`, marking cells whose `dateKey` matches the `dateKey` of a record from `loadAllDayRecords` with a `Day_Marker` that carries `aria-label`/visible text stating the flow level and mood rating, followed by the symptom names as a comma-separated text list when the record has any (Requirements 7.8, 7.9, 11.5), and setting `disabled`/`aria-disabled` plus visible "unavailable" text for `disabled` cells (never color-only, Requirement 11.5).
- `DayForm` opens for a selected `dateKey`, pre-filling from `loadDayRecord(vault, dateKey)` (list-and-match) if present, else defaulting flow to `'none'`, leaving mood unselected, and leaving every symptom unchecked. It renders the symptoms as a multi-select control: a `<fieldset>` with a `<legend>` and one labelled checkbox per value in `SYMPTOMS` (each at least 44 by 44 px with a visible focus ring). Symptoms are optional. On submit without a mood rating it shows a text error and does not call `saveDayRecord`; with a mood rating it saves whatever symptoms are checked, including none. The saved `symptoms` array is built from the checked boxes, so it holds each value at most once. On successful save it shows a text confirmation.
- `EraseControl` mirrors witness's `ExorcisePanel`: asks for the passphrase, calls `vault.verifyPassphrase`, and only on `true` calls `vault.exorcise()` then the parent's `onErased` to swap in a fresh `VaultHandle` and return to `Weather_App`. On `false`, shows a text error and makes no vault call that could mutate state.

### Build configuration

`vite.config.ts`, `tsconfig.json`, and `playwright.config.ts` are copied from witness verbatim except for paths and the decoy title string, preserving: CSP injected only in the `apply: 'build'` plugin hook, `base: './'`, `build.modulePreload.polyfill: false`, and the same `connect-src 'none'` policy (Requirements 10.3-10.5).

### No-network and no-name-leak verification

- `tests/static/sourceRules.test.ts` (copied/adapted from witness) scans `src/**/*.{ts,tsx,css,html}` for `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, external URLs, `@font-face`, analytics SDK names, direct `idb`/`crypto.subtle` imports — satisfying Requirement 10.1 and the workspace no-network rule.
- The same test builds the app with `vite build` into a temp directory and scans every file in `Build_Output` (`index.html`, all `assets/*.js`, all `assets/*.css`, and any `*.map` files) for the Forbidden_Terms `cycle`, `period`, `menstrual` case-insensitively, and separately for the literal app directory/package name `cycle` leaking through chunk names, identifiers, or comments — satisfying Requirement 9.3 and the task's explicit build-output check. The package is named `@crypt/cycle` only in `package.json`, which is never copied into `dist`; `vaultName.ts` and all displayed strings use Neutral_Names (e.g. `wx-cache` for the IndexedDB name) so the forbidden terms cannot leak through identifiers that get inlined into the bundle.
- Because Vite can embed the package name into asset file names or sourcemap `sourceRoot`/`sources` paths when they derive from the project directory, the scan also greps sourcemap JSON content (not just `.js`/`.css`) and the `dist` file list itself for the forbidden terms and for the string `cycle`-as-app-name, failing the test if the workspace folder name or package name appears anywhere in `Build_Output`.

## Data Models

```ts
// log/dayRecordTypes.ts
type FlowLevel = 'none' | 'light' | 'medium' | 'heavy';
type MoodRating = 1 | 2 | 3 | 4 | 5;
type Symptom = 'cramps' | 'headache' | 'bloating' | 'fatigue' | 'acne' | 'tender';
type DateKey = string; // YYYY-MM-DD, local calendar date

interface DayRecord {
  dateKey: DateKey;  // exists only inside the encrypted record content
  flowLevel: FlowLevel;
  moodRating: MoodRating;
  symptoms: Symptom[];  // unique, may be empty; inside the encrypted record content
}

// What vault.list() returns: the content above plus the plaintext Record_Id
// that vault.put() assigned (a random UUID). The Record_Id never encodes a date.
type StoredDayRecord = DayRecord & { id: string };
```

The Record_Id is the only part of a Day_Record visible without the Passphrase, and it is random, so it carries no information about the date or the content. No other persisted shape exists. The vault's `meta` store (salt/verifier) and `records` store (encrypted `DayRecord`s) are managed entirely inside crypt-core; Cycle_App never reads IndexedDB directly (Requirement 12.1).

## Error Handling

- `vault.unlock()` failure (wrong passphrase or corrupt verifier) is caught at the `Weather_App` search-submit handler and at `SetupScreen`'s submit handler; both render a generic text message and never distinguish "wrong passphrase" from "no vault" (Requirement 2.6).
- `VaultExorcisedError` thrown outside the erase flow (e.g. background exorcise mid-operation) is caught at `App.tsx`'s `window.unhandledrejection` listener, same as witness, and resets to the boot sequence.
- `DayForm` save errors (missing mood rating) are pure client-side validation, never reach the vault, and render a text `role="alert"` message without writing.
- `EraseControl` treats `verifyPassphrase` resolving `false` as a recoverable error (text message, vault untouched) and treats a thrown `VaultExorcisedError` during `exorcise()` as already-erased (proceeds to the post-erase state, same as witness's `ExorcisePanel`).
- All catch blocks avoid leaking any detail that could distinguish failure causes in text shown to the user, keeping Weather_App's observable behavior uniform (Requirement 2.6, 9.1).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: List-and-match save keeps exactly one record per date with the latest values

For any sequence of day-record saves (each a `(DateKey, FlowLevel, MoodRating, symptoms)` tuple) applied in order through `saveDayRecord`, the records returned by `vault.list()` contain exactly one record per distinct `dateKey` that appeared in the sequence, and that record's `flowLevel` and `moodRating` equal the values, and its `symptoms` equal the set, from the last save in the sequence for that `dateKey`. Moreover, for any save whose `dateKey` already had a record, the Record_Id of that record is unchanged after the save, and for any save whose `dateKey` had no record, the total record count grows by exactly one.

**Validates: Requirements 6.5, 6.6, 6.7, 6.8, 13.1**

### Property 2: Day-record round-trip preserves flow, mood, and symptoms

For any valid `DayRecord`, including one whose `symptoms` array is empty and one containing any subset of the six `Symptom` values, saving it through `saveDayRecord` and then loading it by its `dateKey` through `loadDayRecord` (list-and-match) yields a record whose `dateKey`, `flowLevel`, and `moodRating` are equal to the saved values and whose `symptoms`, compared as a set, equal the saved symptoms. The loaded array contains no duplicate values.

**Validates: Requirements 6.14, 6.15, 6.16, 6.17, 13.3**

### Property 3: Flow level round-trips through its stored form

For any value in the set `none`, `light`, `medium`, `heavy`, saving a `DayRecord` carrying that `flowLevel` and loading it back by its `dateKey` yields the same `flowLevel` value.

**Validates: Requirements 13.4**

### Property 4: Form reflects stored state, or the no-record default, exactly

For any `DateKey` and any vault state, opening the day entry form for that date shows `flowLevel = 'none'`, no `moodRating` selected, and no symptom checked when no `DayRecord` exists for that date, and shows exactly the stored `flowLevel` and `moodRating` with exactly the stored symptoms checked when one does exist.

**Validates: Requirements 6.2, 6.3, 6.10, 6.14, 6.15**

### Property 5: Saving without a mood rating never writes a record

For any `DateKey`, `FlowLevel`, and set of checked symptoms, submitting the day entry form with no `moodRating` selected leaves the vault's record set for that `DateKey` unchanged (absent if it was absent, untouched if it already existed) and displays a text error.

**Validates: Requirements 6.4, 6.16**

### Property 6: Future dates are disabled everywhere and cannot be written

For any "today" date and any date strictly after it, that date's cell in `Month_Grid` and its day entry form are disabled, and any attempted save for that date leaves the vault's record set for that date unchanged.

**Validates: Requirements 6.11, 7.7**

### Property 7: Month grid contains exactly the days of the month, each under the correct weekday

For any year and month, including February in both leap and non-leap years, `buildMonthGrid` returns exactly as many cells as that month has days, and each cell's `weekdayColumn` equals the actual weekday of its calendar date.

**Validates: Requirements 7.2, 13.2**

### Property 8: Month navigation moves to the correct adjacent month

For any displayed year and month, choosing the next-month or previous-month control produces the month immediately after or before it respectively, correctly rolling over the year at December/January.

**Validates: Requirements 7.3**

### Property 9: A marker appears on a date if and only if that date has a stored record

For any set of `DayRecord`s and any displayed month, a date cell shows a `Day_Marker` exactly for the dates in that month that have a stored record, and shows no marker for every other date.

**Validates: Requirements 7.4, 7.5**

### Property 10: Selecting a non-future date opens its form

For any displayed month and any date in it that is not after "today", selecting that date's cell opens the day entry form for that exact date.

**Validates: Requirements 7.6**

### Property 11: Day markers state their flow, mood, and symptoms as text

For any stored `DayRecord`, the `Day_Marker` rendered for its date carries a text alternative (visible text or `aria-label`) that states both its `flowLevel` and its `moodRating`, and that contains the name of every symptom in its `symptoms` array when that array is non-empty.

**Validates: Requirements 7.8, 7.9, 11.5**

### Property 12: Reveal gesture triggers exactly at the 800ms hold threshold

For any hold duration in milliseconds, whether produced by a pointer press on `Temperature_Display` or by holding Enter or Space while it is focused, the `Search_Field` becomes visible if and only if the hold duration is at least 800ms.

**Validates: Requirements 2.2, 2.3, 2.7**

### Property 13: Non-passphrase search submissions are indistinguishable regardless of vault existence

For any submitted string that is not the vault's passphrase, and for either vault state (a vault exists or none does), `Weather_App` renders the same `No_Results_Message` text and the same visible layout, and starts no setup flow.

**Validates: Requirements 2.4, 2.5, 2.6, 3.1**

### Property 14: Passphrase setup succeeds only when length, confirmation, and acknowledgement all hold

For any candidate passphrase, confirmation string, and acknowledgement flag, `canCreateVault` returns `true`, and only then does `SetupScreen` create the vault, exactly when the passphrase is at least 8 characters long, the confirmation string equals the passphrase, and the acknowledgement flag is `true`; in every other combination it displays a text error and creates no vault.

**Validates: Requirements 3.3, 3.4, 3.5, 3.7**

### Property 15: A vault unlocks with the passphrase it was created with, and only that one

For any passphrase used to create a vault, submitting that exact passphrase through `Search_Field` unlocks the vault and displays `Log_App`; submitting any other string does not unlock it.

**Validates: Requirements 4.1, 4.2**

### Property 16: A locked vault exposes no day-record content in the DOM

For any set of stored `DayRecord`s, while the vault is locked the rendered DOM contains no text drawn from those records' dates, flow levels, or mood ratings.

**Validates: Requirements 4.6**

### Property 17: Quick exit locks the vault and clears all Log_App state from view

For any `Log_App` state (including arbitrary displayed day records and any open form), performing Quick_Exit calls `lock()` on the `Vault_Handle`, displays `Weather_App` with `Search_Field` hidden, and leaves no Log_App content in the DOM.

**Validates: Requirements 5.3, 5.4**

### Property 18: Erase succeeds only with the correct passphrase and otherwise leaves the vault unchanged

For any vault holding an arbitrary set of `DayRecord`s and any string entered at the erase prompt, `exorcise()` is called and `Weather_App` is displayed exactly when the entered string is the vault's passphrase; for every other entered string, a text error is shown and the vault's record set is unchanged.

**Validates: Requirements 8.4, 8.5**

### Property 19: After erasing, the app behaves as if no vault exists

For any vault that has been erased through the Erase_Control, a later `Search_Field` submission of any string produces the same behavior described in Property 13 for the no-vault case, and `hasVault` reports `false`.

**Validates: Requirements 8.6**

### Property 20: The document title never deviates from the decoy title

For any sequence of navigation actions among `Weather_App`, `Search_Field`, `Setup_Screen`, `Log_App`, and the erase prompt, the document title equals `Decoy_Title` after every action in the sequence.

**Validates: Requirements 9.5**

### Property 21: No stored record id ever contains a date string

For any sequence of day-record saves over any `DateKey` values (including repeated dates, so both the create path and the update path run), every Record_Id returned by `vault.list()` afterwards contains none of the Date_String encodings of any `DateKey` in the sequence: `YYYY-MM-DD`, `YYYYMMDD`, `YYYY/MM/DD`, and the Unix timestamp of that date in seconds and in milliseconds.

**Validates: Requirements 6.9, 13.5**

## Testing Strategy

**Unit tests** (`tests/unit/`) cover specific examples and integration points that property tests should not duplicate:
- Cold-open shows only `Weather_App`, no `Log_App` element (Requirement 1.4).
- `Weather_App` renders `Temperature_Display` and 7 forecast rows from bundled static data (Requirement 1.1-1.3).
- `Search_Field` is absent until the Reveal_Gesture fires once (Requirement 2.1).
- `Setup_Screen` shows the one-time explanation and requires the acknowledgement checkbox; the explanation does not reappear after setup completes (Requirement 3.2, 3.6, 3.9).
- Vault creation calls `lock()` and returns to `Weather_App` (Requirement 3.8).
- Saving a record shows a text confirmation (Requirement 6.12).
- `DayForm` renders six labelled symptom checkboxes inside a fieldset, all unchecked for a new date, and saves with only a mood rating selected producing `symptoms: []` (Requirements 6.13, 6.14, 6.16).
- Save call shapes, using a spy `VaultHandle` over the real vault: saving a new date calls `vault.list()` once and then `vault.put` with an object that has no `id` key (Requirement 6.6, 6.8); saving a date that already has a record calls `vault.put` with `id` equal to that record's id (Requirement 6.7). Two overlapping saves for the same new date still yield one record, which exercises the save queue.
- `Month_Grid` shows the current month on first open (Requirement 7.1).
- `Erase_Control` is labelled "Erase everything", asks for the passphrase on activation, and offers no single-record delete control (Requirement 8.1-8.3).
- Neutral_Name constants are used for the IndexedDB name and storage keys, the app icon, manifest values, and any externally visible label (Requirement 9.2, 9.4, 9.6).

**Property tests** (`tests/properties/`, fast-check, ≥100 runs each) implement Properties 1-21 above, using the same `fake-indexeddb` + reduced-PBKDF2-iteration pattern as `apps/witness/tests/properties/entryStore.test.ts` for any property that exercises a real `VaultHandle`. Properties 1, 2, 3, and 21 generate arbitrary save sequences with a `fc.array` of `(DateKey, FlowLevel, MoodRating, symptoms)` tuples, where `symptoms` comes from `fc.uniqueArray(fc.constantFrom(...SYMPTOMS))` so it covers the empty set and every subset drawn from a small pool of dates so repeated dates are common. Property 1 checks `vault.list()` after every save. Property 21 reads Record_Ids from `vault.list()` (each listed record carries the same `id` that is stored in plaintext in IndexedDB) and checks that none contains any encoding of any generated date. It checks the specific encodings of the generated dates rather than a generic digit-run regex, because a random UUID can legitimately contain eight consecutive decimal digits and a generic pattern would make the test flaky. Pure calendar/gesture/validation logic (Properties 6-9, 12, 14, 20) is tested directly against `monthGridModel.ts`, `revealGesture.ts`, and `passphraseRules.ts` without needing a vault at all.

**Static tests** (`tests/static/`) adapt `apps/witness/tests/static/sourceRules.test.ts`: scan `src/**` for forbidden network APIs and external URLs, then build to a temp directory and scan every `Build_Output` file — `index.html`, all JS/CSS bundles, and any sourcemaps — for the Forbidden_Terms `cycle`, `period`, `menstrual`, and for the literal strings `cycle`/`@crypt/cycle` leaking via chunk names, identifiers, comments, or sourcemap paths. Also asserts the CSP meta tag, relative asset URLs, `base: './'`, and no manifest leakage, matching Requirements 9.3, 10.1-10.5.

**Accessibility tests** (`tests/a11y/`) run axe-core against `Weather_App`, the day entry form, and `Month_Grid`, asserting zero violations (Requirement 14.5), covering contrast, labels, and focus visibility that property tests cannot assert directly.

**End-to-end tests** (`tests/e2e/`, Playwright against the built `dist`) cover: zero network requests across a full session (setup, log, Quick_Exit, erase) (Requirement 14.1); cold open shows only `Weather_App` (14.2); document title stays `Weather` across every view (14.3); wrong-passphrase submission shows `No_Results_Message` (14.4); and a full build/visible-text scan for Forbidden_Terms (14.6).
