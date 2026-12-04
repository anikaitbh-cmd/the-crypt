# Implementation Plan: cycle-app

## Overview

Build `apps/cycle` in TypeScript (strict), mirroring `apps/witness`. Work proceeds bottom-up: scaffold, then the pure data and calendar logic, then the Weather decoy, setup, and Log UI, then `App.tsx` wiring, then static, accessibility, and end-to-end tests. All Vault access goes through `@crypt/core`. No new dependencies are added and no network API is used.

## Tasks

- [x] 1. Scaffold `apps/cycle` from `apps/witness`
  - Create `apps/cycle/package.json` (name `@crypt/cycle`, same dependencies and scripts as witness, nothing added), `tsconfig.json` (strict), `vite.config.ts` (CSP with `connect-src 'none'` injected only in the build plugin, `base: './'`, `build.modulePreload.polyfill: false`), `playwright.config.ts`, and the Vitest setup used by witness
  - Create `index.html` with title `Weather`, `src/main.tsx`, and `src/vaultName.ts` with Neutral_Name constants (for example `wx-cache`) for the IndexedDB name and every storage key
  - Add empty `tests/properties`, `tests/unit`, `tests/static`, `tests/a11y`, `tests/e2e` folders matching witness
  - Ensure no file, name, manifest value, or icon contains a Forbidden_Term
  - _Requirements: 9.2, 9.4, 9.6, 10.3, 10.4, 10.5, 10.6, 12.2_

- [x] 2. Implement Day_Record types and store
  - [x] 2.1 Create `src/log/dayRecordTypes.ts`
    - Define `FlowLevel`, `MoodRating`, `DateKey`, `DayRecord`; export `SYMPTOMS` (`cramps`, `headache`, `bloating`, `fatigue`, `acne`, `tender`) and `type Symptom`; `DayRecord.symptoms: Symptom[]` holds unique values, may be empty, and is stored inside the encrypted record
    - Implement `isDateKey` (shape plus valid calendar date) and `toDateKey` (local date, no UTC shift)
    - Define `StoredDayRecord = DayRecord & { id: string }` for records returned by `vault.list()`; `dateKey` lives only inside the encrypted record and is never used as the Record_Id
    - _Requirements: 6.5, 6.9, 6.17_

  - [x] 2.2 Create `src/log/dayRecordStore.ts`
    - Implement `loadAllDayRecords` (`vault.list()` cast to `StoredDayRecord[]`) and `loadDayRecord(vault, dateKey)` (list-and-match on the decrypted `dateKey`, `undefined` when none) using only `VaultHandle`
    - Implement internal `saveNow`: call `loadDayRecord`; if a match exists call `vault.put({ ...record, id: existing.id })`, otherwise call `vault.put({ ...record })` with no `id` field so `put` assigns a random Record_Id. Never derive an `id` from `dateKey`
    - Implement exported `saveDayRecord` that serializes all saves through a module-level promise queue (`queue.then(() => saveNow(...))`, with the stored chain recovering from failures via `catch`), so overlapping saves for a new date cannot create two records
    - Pass `symptoms` through unchanged in both `put` calls; it is part of the encrypted record content and never part of the Record_Id
    - Let `VaultLockedError` and `VaultExorcisedError` propagate unchanged
    - _Requirements: 6.5, 6.6, 6.7, 6.8, 6.9, 12.1_

  - [x] 2.3 Write property test for list-and-match save
    - File: `tests/properties/saveOverwrite.test.ts`, using `fake-indexeddb` and reduced PBKDF2 iterations as in witness's `entryStore.test.ts`; generate save sequences from a small pool of dates so repeats are common, with `symptoms` from `fc.uniqueArray(fc.constantFrom(...SYMPTOMS))`, and check `vault.list()` after every save
    - **Property 1: List-and-match save keeps exactly one record per date with the latest values**
    - Also assert the surviving record's `symptoms` equal, as a set, those of the last save for that date
    - Also assert that an existing date keeps its Record_Id after a save and that a new date grows the record count by exactly one
    - **Validates: Requirements 6.5, 6.6, 6.7, 6.8, 13.1**

  - [x] 2.4 Write property test for record round-trip
    - File: `tests/properties/dayRecordRoundTrip.test.ts`; generate `symptoms` with `fc.uniqueArray(fc.constantFrom(...SYMPTOMS))` so the empty set and every subset occur; assert `symptoms` equal as a set and contain no duplicates
    - **Property 2: Day-record round-trip preserves flow, mood, and symptoms**
    - **Validates: Requirements 6.14, 6.15, 6.16, 6.17, 13.3**

  - [x] 2.5 Write property test for flow level round-trip
    - File: `tests/properties/flowLevelRoundTrip.test.ts`
    - **Property 3: Flow level round-trips through its stored form**
    - **Validates: Requirements 13.4**

  - [x] 2.6 Write property test for date-free record ids
    - File: `tests/properties/recordIdNoDate.test.ts`, same `fake-indexeddb` and reduced PBKDF2 setup; generate save sequences over a small pool of dates so both the create and update paths run
    - Read Record_Ids from `vault.list()` and assert none contains any Date_String encoding of any generated date: `YYYY-MM-DD`, `YYYYMMDD`, `YYYY/MM/DD`, and the date's Unix timestamp in seconds and in milliseconds; check these specific encodings, not a generic digit-run regex, since a random UUID can contain eight decimal digits
    - **Property 21: No stored record id ever contains a date string**
    - **Validates: Requirements 6.9, 13.5**

- [x] 3. Implement calendar model
  - [x] 3.1 Create `src/log/monthGridModel.ts`
    - Implement `buildMonthGrid(year, month, today)` returning one `MonthCell` per day with `weekdayColumn` and `disabled` (after today)
    - Implement `adjacentMonth(year, month, delta)` with year rollover
    - _Requirements: 7.2, 7.3, 7.7, 6.11_

  - [x] 3.2 Write property test for month grid
    - File: `tests/properties/monthGrid.test.ts`
    - **Property 7: Month grid contains exactly the days of the month, each under the correct weekday**
    - **Validates: Requirements 7.2, 13.2**

  - [x] 3.3 Write property test for month navigation
    - File: `tests/properties/monthNavigation.test.ts`
    - **Property 8: Month navigation moves to the correct adjacent month**
    - **Validates: Requirements 7.3**

  - [x] 3.4 Write property test for future-date disabling in the model
    - File: `tests/properties/futureDates.test.ts`
    - **Property 6: Future dates are disabled everywhere and cannot be written**
    - **Validates: Requirements 6.11, 7.7**

- [x] 4. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Implement Weather decoy
  - [x] 5.1 Create `src/weather/revealGesture.ts`
    - Implement `isRevealed(holdMs)` (`>= 800`) and shared hold-timer helpers for pointer press and Enter/Space keydown on Temperature_Display
    - _Requirements: 2.2, 2.3, 2.7_

  - [x] 5.2 Create `src/weather/SearchField.tsx`
    - Labelled input, submit handler: `hasVault` false renders No_Results_Message; otherwise `verifyPassphrase`, then `unlock` and the unlocked-mode callback on success; failure renders identical No_Results_Message markup
    - Show a labelled link to the Setup_Screen only when revealed and no Vault exists
    - _Requirements: 2.2, 2.4, 2.5, 2.6, 3.1, 3.2, 4.1, 4.3_

  - [x] 5.3 Create `src/weather/forecastData.ts` and `src/weather/Weather.tsx`
    - Static 7-day forecast for one city (weekday, condition, high, low), Temperature_Display, SearchField mounted only after the Reveal_Gesture, no Forbidden_Terms in visible text
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.1, 2.2, 2.3, 2.7_

  - [x] 5.4 Write property test for reveal gesture
    - File: `tests/properties/revealGesture.test.ts`
    - **Property 12: Reveal gesture triggers exactly at the 800ms hold threshold**
    - **Validates: Requirements 2.2, 2.3, 2.7**

  - [x] 5.5 Write property test for indistinguishable search failures
    - File: `tests/properties/searchIndistinguishable.test.ts`
    - **Property 13: Non-passphrase search submissions are indistinguishable regardless of vault existence**
    - **Validates: Requirements 2.4, 2.5, 2.6, 3.1**

  - [x] 5.6 Write unit tests for Weather
    - File: `tests/unit/weather.test.tsx`
    - Cold open shows only Weather_App; 7 forecast rows; Search_Field absent until reveal; no Forbidden_Terms in visible text
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 2.1_

- [x] 6. Implement first-run setup
  - [x] 6.1 Create `src/setup/passphraseRules.ts`
    - Implement `canCreateVault({ passphrase, confirmation, acknowledged })`
    - _Requirements: 3.3, 3.4, 3.7_

  - [x] 6.2 Create `src/setup/SetupScreen.tsx`
    - Passphrase, confirmation, and acknowledgement checkbox with labels; one-time explanation text (long-press temperature, enter passphrase in search field, no recovery); text error and no Vault write when `canCreateVault` is false
    - On success: `unlock` to create the Vault, then `lock()`, set the setup-complete flag under a Neutral_Name, and return to Weather_App
    - _Requirements: 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9_

  - [x] 6.3 Write property test for setup gate
    - File: `tests/properties/passphraseRules.test.ts`
    - **Property 14: Passphrase setup succeeds only when length, confirmation, and acknowledgement all hold**
    - **Validates: Requirements 3.3, 3.4, 3.5, 3.7**

  - [x] 6.4 Write unit tests for SetupScreen
    - File: `tests/unit/setup.test.tsx`
    - Explanation shown and acknowledgement required; `lock()` called after creation; explanation not shown again after setup
    - _Requirements: 3.6, 3.7, 3.8, 3.9_

- [x] 7. Implement Log_App
  - [x] 7.1 Create `src/log/DayForm.tsx`
    - Labelled date, Flow_Level selector (default `none`), Mood_Rating selector (1-5, none preselected); symptoms multi-select as a `<fieldset>` with a `<legend>` and one labelled checkbox per `SYMPTOMS` value (44x44 px targets, visible focus ring), default all unchecked, optional; prefill flow, mood, and checked symptoms via `loadDayRecord` (list-and-match) when a record exists; the saved `symptoms` array is built from the checked boxes (unique, may be empty); `role="alert"` text error and no write when mood is missing; save only through `saveDayRecord`; text confirmation on save; disabled for future dates; saving requires only a mood rating
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.10, 6.11, 6.12, 6.13, 6.14, 6.15, 6.16, 6.17_

  - [x] 7.2 Create `src/log/MonthGrid.tsx`
    - Weekday-aligned cells, previous/next controls, Day_Marker with text alternative stating flow and mood plus a comma-separated list of symptom names when the record has any, future cells disabled with visible text, selecting an enabled cell opens the form
    - _Requirements: 7.1, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 11.5_

  - [x] 7.3 Create `src/log/EraseControl.tsx`
    - Button labelled "Erase everything"; prompts for passphrase; `verifyPassphrase` true then `exorcise()` then `onErased`; false shows text error and leaves Vault unchanged; treat `VaultExorcisedError` during erase as already erased; no single-record delete control
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5_

  - [x] 7.4 Create `src/log/Log.tsx`
    - Compose MonthGrid, DayForm, and EraseControl; load records via `dayRecordStore`; current month on open
    - _Requirements: 6.1, 7.1, 8.1_

  - [x] 7.5 Write property test for form state
    - File: `tests/properties/formState.test.tsx`; include symptoms: none checked with no record, exactly the stored set checked otherwise
    - **Property 4: Form reflects stored state, or the no-record default, exactly**
    - **Validates: Requirements 6.2, 6.3, 6.10, 6.14, 6.15**

  - [x] 7.6 Write property test for missing mood
    - File: `tests/properties/missingMood.test.tsx`
    - Vary the checked symptoms; a missing mood blocks the save whatever is checked
    - **Property 5: Saving without a mood rating never writes a record**
    - **Validates: Requirements 6.4, 6.16**

  - [x] 7.7 Write property test for markers
    - File: `tests/properties/markers.test.tsx`
    - **Property 9: A marker appears on a date if and only if that date has a stored record**
    - **Validates: Requirements 7.4, 7.5**

  - [x] 7.8 Write property test for date selection
    - File: `tests/properties/dateSelection.test.tsx`
    - **Property 10: Selecting a non-future date opens its form**
    - **Validates: Requirements 7.6**

  - [x] 7.9 Write property test for marker text
    - File: `tests/properties/markerText.test.tsx`; generate symptoms as unique subsets and assert each symptom name appears in the marker text
    - **Property 11: Day markers state their flow, mood, and symptoms as text**
    - **Validates: Requirements 7.8, 7.9, 11.5**

  - [x] 7.10 Write property test for erase
    - File: `tests/properties/erase.test.tsx`
    - **Property 18: Erase succeeds only with the correct passphrase and otherwise leaves the vault unchanged**
    - **Validates: Requirements 8.4, 8.5**

  - [x] 7.11 Write unit tests for Log_App
    - File: `tests/unit/log.test.tsx`
    - Saving shows a text confirmation; six labelled symptom checkboxes shown, all unchecked for a new date; saving with only a mood stores `symptoms: []`; current month shown on open; Erase_Control label and passphrase prompt; no single-record delete control
    - Spy `VaultHandle` over the real vault: saving a new date calls `vault.list()` once, then `vault.put` with an object that has no `id` key; saving an existing date calls `vault.put` with `id` equal to the existing record's id; two overlapping saves for the same new date yield one record (save queue)
    - _Requirements: 6.6, 6.7, 6.8, 6.12, 6.13, 6.14, 6.16, 7.1, 8.1, 8.2, 8.3_

- [x] 8. Wire the app together
  - [x] 8.1 Create `src/App.tsx` and `src/app.css`
    - Open the Vault with the Neutral_Name; boot with `hasVault`; render Weather or SetupScreen as decoy and Log as real app inside `Disguise` with `decoyTitle="Weather"`, the required `gesture={SPARE_GESTURE}` (key sequence F13 to F18, as in witness), and `onExternalUnlock` (store `requestUnlockedMode` in a ref and pass it to Weather/SearchField, which calls it after a successful `unlock`); do not mount `QuickExit` separately, because `Disguise` mounts it in unlocked mode (Esc and triple tap call `lock()` and return to Weather with Search_Field hidden); reset to boot on `VaultExorcisedError` and after erase
    - CSS: visible focus ring, 4.5:1 contrast, 44x44 px targets, `prefers-reduced-motion` disables transitions and animations, state never by color alone
    - Keep the document title `Weather` in every view
    - _Requirements: 4.1, 4.2, 4.4, 4.5, 4.6, 5.1, 5.2, 5.3, 5.4, 5.5, 8.4, 8.6, 9.5, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 12.1_

  - [x] 8.2 Write property test for unlock
    - File: `tests/properties/unlock.test.tsx`
    - **Property 15: A vault unlocks with the passphrase it was created with, and only that one**
    - **Validates: Requirements 4.1, 4.2**

  - [x] 8.3 Write property test for locked DOM
    - File: `tests/properties/lockedDom.test.tsx`
    - **Property 16: A locked vault exposes no day-record content in the DOM**
    - **Validates: Requirements 4.6**

  - [x] 8.4 Write property test for quick exit
    - File: `tests/properties/quickExit.test.tsx`
    - **Property 17: Quick exit locks the vault and clears all Log_App state from view**
    - **Validates: Requirements 5.3, 5.4**

  - [x] 8.5 Write property test for post-erase behaviour
    - File: `tests/properties/postErase.test.tsx`
    - **Property 19: After erasing, the app behaves as if no vault exists**
    - **Validates: Requirements 8.6**

  - [x] 8.6 Write property test for document title
    - File: `tests/properties/documentTitle.test.tsx`
    - **Property 20: The document title never deviates from the decoy title**
    - **Validates: Requirements 9.5**

- [x] 9. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Static, accessibility, and end-to-end tests
  - [x] 10.1 Write static source and build-output tests
    - File: `tests/static/sourceRules.test.ts`, adapted from witness
    - Scan `src/**` for `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, external URLs, `@font-face`, analytics names, and direct `idb` or `crypto.subtle` use
    - Build to a temp directory and scan every Build_Output file (HTML, JS, CSS, source maps, file names) for `cycle`, `period`, `menstrual`; assert the CSP meta tag with `connect-src 'none'`, relative asset URLs, and `<title>Weather</title>`
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.6, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 12.1, 14.6_

  - [x] 10.2 Write axe-core accessibility tests
    - File: `tests/a11y/cycle.a11y.test.tsx`
    - Zero violations for Weather_App, the day form, and Month_Grid
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 14.5_

  - [x] 10.3 Write Playwright end-to-end tests
    - File: `tests/e2e/cycle.spec.ts`
    - Zero network requests after page load across setup, logging, Quick_Exit, and erase; cold open shows only Weather_App; title equals `Weather` on cold open, Search_Field view, Log_App, and after Quick_Exit; wrong passphrase shows No_Results_Message; visible-text scan for Forbidden_Terms
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.6_

- [x] 11. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP, except task 2.6 (Property 21, no stored record id contains a date string), which is required
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests validate universal correctness properties from the design
- Unit tests validate specific examples and edge cases
- Property tests that exercise a real `VaultHandle` use `fake-indexeddb` and reduced PBKDF2 iterations, as witness does
- No task may add a dependency or a network API; stop and ask the user if a feature seems to need one

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "3.1"] },
    { "id": 3, "tasks": ["2.3", "2.4", "2.5", "2.6", "3.2", "3.3", "3.4"] },
    { "id": 4, "tasks": ["4"] },
    { "id": 5, "tasks": ["5.1", "5.2", "6.1", "7.1", "7.2", "7.3"] },
    { "id": 6, "tasks": ["5.3", "5.4", "6.2", "6.3", "7.4", "7.5", "7.6", "7.7", "7.9", "7.10"] },
    { "id": 7, "tasks": ["5.5", "5.6", "6.4", "7.8", "7.11", "8.1"] },
    { "id": 8, "tasks": ["8.2", "8.3", "8.4", "8.5", "8.6"] },
    { "id": 9, "tasks": ["9"] },
    { "id": 10, "tasks": ["10.1", "10.2", "10.3"] },
    { "id": 11, "tasks": ["11"] }
  ]
}
```
