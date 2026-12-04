# Implementation Plan: Witness

## Overview

Language: TypeScript (strict), as used by the design. Order of work: crypt-core additions first (hashChain, hasVault, verifyPassphrase, Disguise `onExternalUnlock`), then the Witness app, then axe and Playwright tests. The import side of Requirement 9 (9.4 to 9.8) is built last and is optional, together with the round-trip property 9.9, which needs import.

Export (9.1 to 9.3, 9.10) and every other task stays required. No required task depends on an optional import task. The Settings screen works with Export and Erase everything only. The Import action appears only after the optional import tasks are done.

Constraints that apply to every task:
- Apps import only from `@crypt/core`. They never touch IndexedDB, `idb`, or `crypto.subtle`.
- No `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, remote fonts, CDN assets, or service workers under `apps/witness`.
- No new dependencies beyond Vite, `@vitejs/plugin-react`, and Playwright. Ask the user before adding anything else.
- The word "Witness" must not appear in page title, visible text, accessible names, manifest, or built asset names.
- Test sub-tasks outside the import work are required, not optional. Requirement 13.9 and the crypt-style rule require a property test for every crypt-core addition.

## Tasks

- [ ] 1. Add the hash chain helper to crypt-core
  - [ ] 1.1 Implement `hashChain.ts` and export it
    - Create `skeleton/packages/crypt-core/src/hashChain.ts` with `EntryContent`, `ChainEntry`, `GENESIS_HASH` (64 zeros), `computeEntryHash`, and `verifyChain`
    - Canonical encoding is `JSON.stringify` over a fixed key order: `seq`, `timestamp`, `description`, `location`, `previousHash`
    - Hash with SHA-256 and return lowercase hex. This is the only place that hashes
    - Re-export all of it from `skeleton/packages/crypt-core/src/index.ts`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.14_

  - [ ] 1.2 Write property tests for the hash chain helper
    - File: `skeleton/packages/crypt-core/tests/properties/hashChain.test.ts`
    - Generators cover empty strings and non-ASCII text
    - **Property 10: Untouched hash chains verify as intact**
    - **Property 11: Modifying content changes the detected index**
    - **Property 12: Removing a non-last entry is detected at its position**
    - **Property 13: Swapping two entries is detected at the earlier position**
    - **Property 14: Replacing a stored hash is detected at that index**
    - **Property 15: computeEntryHash is deterministic**
    - **Validates: Requirements 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13**

- [ ] 2. Add `hasVault` to crypt-core
  - [ ] 2.1 Implement `hasVault(dbName)`
    - Add to `skeleton/packages/crypt-core/src/vault.ts`, using the existing `openDb` and `readSalt` from `storage.ts`
    - Read only. It never writes, derives a key, or touches the verifier. A database with no salt returns `false` and gets no salt or verifier created
    - Re-export from `index.ts`
    - _Requirements: 3.1_

  - [ ] 2.2 Write property test for `hasVault`
    - File: `skeleton/packages/crypt-core/tests/properties/hasVault.test.ts` using the existing fake-indexeddb fixtures
    - **Property 9: hasVault reports existence without side effects**
    - **Validates: Requirements 3.1, 13.9**

- [ ] 3. Add `verifyPassphrase` to crypt-core
  - [ ] 3.1 Implement `VaultHandle.verifyPassphrase`
    - Add the signature to the `VaultHandle` interface and the implementation in `skeleton/packages/crypt-core/src/vault.ts`
    - Read salt, derive the key with the vault's PBKDF2 iteration count, try to decrypt the stored verifier, and resolve `true` only on the expected plaintext
    - Resolve `false` on a wrong passphrase, a missing salt or verifier, or any derivation or decryption failure. Never fall into `unlock`'s create-on-missing-salt branch
    - Do not call `applyTransition`, assign `session.key`, or register anything with the reference tracker. Drop the derived key before resolving. Never write
    - Check for `exorcised` on entry and again after each async step, and throw `VaultExorcisedError`
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8_

  - [ ] 3.2 Write property tests for `verifyPassphrase`
    - File: `skeleton/packages/crypt-core/tests/properties/verifyPassphrase.test.ts`
    - Use the `unlocked` and `locked` states, and compare tracker live references, `state`, `session.key`, and stored bytes before and after
    - **Property 20: verifyPassphrase accepts the creating passphrase without side effects**
    - **Property 21: verifyPassphrase rejects any other passphrase without side effects**
    - **Property 22: verifyPassphrase on a missing vault returns false and creates nothing**
    - **Validates: Requirements 14.9, 14.10, 14.11, 14.4, 14.8**

  - [ ] 3.3 Write example tests for `verifyPassphrase` error paths
    - File: `skeleton/packages/crypt-core/tests/verifyPassphrase.test.ts`
    - Already-exorcised handle throws `VaultExorcisedError`
    - `exorcise()` completing mid-call (use the `deferred` fixture) throws `VaultExorcisedError`
    - Regression: the correct passphrase on an `unlocked` vault resolves `true`
    - _Requirements: 14.5, 14.9_

- [ ] 4. Extend `Disguise` with `onExternalUnlock`
  - [ ] 4.1 Add the optional `onExternalUnlock` prop
    - Edit `skeleton/packages/crypt-core/src/components/Disguise.tsx`
    - On mount, call `onExternalUnlock(register)` once if provided. The decoy registers a `requestUnlockedMode` callback. Calling it sets mode to `unlocked` with the same effects as a successful prompt submit, including `QuickExit` mounting
    - Callers that omit the prop see no change
    - _Requirements: 3.8_

  - [ ] 4.2 Write tests for the `Disguise` extension
    - Extend `skeleton/packages/crypt-core/tests/components/Disguise.test.tsx`
    - The registered callback switches to the real app and mounts `QuickExit`
    - Existing gesture and prompt flow is unchanged when the prop is omitted
    - _Requirements: 3.8_

- [ ] 5. Checkpoint - crypt-core additions
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Scaffold `apps/witness`
  - [ ] 6.1 Create the workspace package and build config
    - Create `apps/witness/package.json` depending on `@crypt/core`, `vite.config.ts` (`base: "./"`, `build.outDir: "apps/witness/dist"`), strict `tsconfig.json`, and `vitest` config. Add `apps/*` to root workspaces if missing
    - `index.html` has `<title>Calculator</title>`, no manifest, and a CSP meta tag containing `default-src 'self'` and `connect-src 'none'`. The tag is applied to the production build only (Vite `transformIndexHtml` with `apply: 'build'`), so hot module replacement still works in dev
    - Create `src/app.css` with visible focus rings, 4.5:1 contrast colors, 44x44 px minimum targets, and a `prefers-reduced-motion: reduce` rule that disables transitions and animations
    - Add a placeholder `src/main.tsx` that renders nothing yet, so typecheck and build run
    - _Requirements: 1.6, 1.7, 11.1, 11.2, 11.4, 12.4, 12.6, 13.1, 13.2, 13.4, 13.5, 13.6, 13.8_

- [ ] 7. Calculator decoy
  - [ ] 7.1 Implement `calculatorEngine.ts`
    - Pure arithmetic over digits, decimal point, `+`, `-`, `×`, `÷`, equals and clear. Division by zero yields `"Error"`. Clear returns the `"0"` state
    - _Requirements: 1.2, 1.3, 1.4, 1.5_

  - [ ] 7.2 Write property tests for the engine
    - File: `apps/witness/tests/properties/calculatorEngine.test.ts`
    - **Property 3: Arithmetic evaluation is correct for valid expressions**
    - **Property 4: Clear always returns to the same reset state**
    - **Validates: Requirements 1.3, 1.4, 1.5**

  - [ ] 7.3 Implement `PasscodeGate.ts`
    - `classifyEqualsPress(buffer)` returns `attemptUnlock` only for a non-empty, digits-only buffer of length 6 or more. Everything else returns `evaluate`
    - _Requirements: 3.3, 3.6, 3.10_

  - [ ] 7.4 Write property test for `classifyEqualsPress`
    - File: `apps/witness/tests/properties/passcodeGate.test.ts`
    - **Property 2: Calculator equals-press classification**
    - **Validates: Requirements 3.3, 3.6, 3.10**

  - [ ] 7.5 Implement `Calculator.tsx`
    - Keypad with labelled, keyboard-operable buttons and a display. On `=`, use `classifyEqualsPress`. For `attemptUnlock`, call `vault.unlock(buffer)`. On success, call the registered `requestUnlockedMode`. On any failure, show the ordinary arithmetic result with no error text or layout change
    - Do not call `unlock` while setup is incomplete. The component receives a flag for that and a `register` hook for `onExternalUnlock`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 3.3, 3.4, 3.5, 3.6, 3.7, 3.10, 12.1, 12.4_

- [ ] 8. First-run setup
  - [ ] 8.1 Implement `passcodeRules.ts` and `SetupScreen.tsx`
    - `validatePasscode(passcode, confirmation)` returns `'too-short'`, `'non-digit'`, `'mismatch'`, or `null`
    - `SetupScreen` has two labelled inputs, rejection messages in text, and a one-time explanation of the unlock gesture, no recovery, and export as backup
    - On a valid passcode, call `vault.unlock(passcode)`, then set `localStorage['witness-setup-complete'] = '1'` only after it resolves
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8_

  - [ ] 8.2 Write tests for setup
    - Property test in `apps/witness/tests/properties/passcodeRules.test.ts`
    - **Property 1: Passcode validation partitions correctly**
    - Unit tests in `apps/witness/tests/unit/setupScreen.test.tsx`: valid passcode creates the vault and sets the flag, invalid input never calls `unlock`
    - **Validates: Requirements 2.3, 2.4, 2.5, 2.7**

- [ ] 9. Log entries
  - [ ] 9.1 Implement `entryTypes.ts` and `entryStore.ts`
    - `Entry`, `entryContentOf`, `loadEntriesOrdered` (sort by `seq`), `nextSeq`, `appendEntry` (links to the previous stored hash or `GENESIS_HASH`, stores `location: ''` when absent, writes with `vault.put`)
    - Add `findSequenceIrregularity(entries)` returning the index of the first gap or duplicate against `1..n`, or `null`
    - _Requirements: 4.3, 4.6, 4.7, 6.1, 6.6_

  - [ ] 9.2 Write property tests for the entry store
    - File: `apps/witness/tests/properties/entryStore.test.ts`
    - **Property 5: Appending an entry assigns sequence, hash, and location correctly**
    - **Property 8: Entries list newest-first and preserve their fields**
    - **Validates: Requirements 4.3, 4.6, 4.7, 4.8, 6.1**

  - [ ] 9.3 Implement `EntryForm.tsx` with validation
    - Labelled timestamp (default now, editable), description, and optional location inputs
    - Export pure `isDescriptionValid` and `isTimestampValid` helpers. Reject with text messages for a whitespace-only description or an invalid timestamp
    - On success, clear the form and reset the timestamp. If `appendEntry` throws, keep the values and show "the entry was not saved"
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.9, 4.10, 12.2_

  - [ ] 9.4 Write tests for the entry form
    - Property tests in `apps/witness/tests/properties/entryFormValidation.test.ts`
    - **Property 6: Whitespace-only descriptions are rejected**
    - **Property 7: Invalid timestamps are rejected**
    - Unit tests in `apps/witness/tests/unit/entryForm.test.tsx`: default timestamp, reset after success, values kept on a forced `put` failure
    - **Validates: Requirements 4.2, 4.4, 4.5, 4.9, 4.10**

  - [ ] 9.5 Implement `EntryList.tsx`
    - Newest first by `seq`, showing timestamp, description, and location. Uses `loadEntriesOrdered`
    - _Requirements: 4.8_

- [ ] 10. Integrity view and demo tampering
  - [ ] 10.1 Implement `IntegrityView.tsx`
    - Load with `loadEntriesOrdered`, check `findSequenceIrregularity`, then call `verifyChain`
    - Intact: "Chain intact". Broken: seq, timestamp, description, and a text statement that this is the first broken link. Result text sits in an `aria-live` region and does not rely on color
    - Include the text that deleting the newest entry cannot be detected by the chain alone and that an earlier export can be compared
    - On a `vault.list()` failure, show generic failure text with a retry control
    - _Requirements: 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 12.5, 12.10_

  - [ ] 10.2 Write tests for the integrity view
    - Property test in `apps/witness/tests/properties/sequenceIrregularity.test.ts`
    - **Property 16: Sequence gaps and duplicates are reported at the first irregularity**
    - Unit tests in `apps/witness/tests/unit/integrityView.test.tsx`: intact text, broken-link text, newest-entry note
    - **Validates: Requirements 6.4, 6.5, 6.6, 6.8**

  - [ ] 10.3 Implement demo mode and `simulateTamper.ts`
    - `isDemoMode(search)` is true only when `demo` equals exactly `1`
    - `simulateTampering(vault)` rewrites the description of a non-newest entry through `vault.put`, keeps its stored hash, returns its `seq`, and throws with fewer than 2 entries
    - Edit `IntegrityView.tsx` to show "Simulate tampering" only in demo mode. Disable it with a "at least 2 entries are needed" message below 2 entries. Re-run verification after tampering. Outside demo mode no edit path is rendered
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6_

  - [ ] 10.4 Write tests for demo tampering
    - Property tests in `apps/witness/tests/properties/simulateTamper.test.ts` and `demoMode.test.ts`
    - **Property 17: Simulated tampering changes one entry and is detected there**
    - **Property 18: Demo Mode is active only for demo=1**
    - Unit tests: button absent without demo, disabled with fewer than 2 entries
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6**

- [ ] 11. Settings: Export and Erase everything
  - [ ] 11.1 Implement `ExportPanel.tsx`
    - Labelled passphrase input. Calls `exportVault(handle, passphrase)` and downloads the bytes locally as `backup-<ISO-date>.bin`. On a throw, show "Export failed" and offer no file
    - Does not depend on any import code
    - _Requirements: 9.1, 9.2, 9.3, 9.10_

  - [ ] 11.2 Implement `ExorcisePanel.tsx`
    - "Erase everything" asks for the passcode in a labelled input. Confirm with `vault.verifyPassphrase` only, never `unlock`
    - `true`: `vault.exorcise()`, clear the setup flag, and hand a new handle from `openVault('witness-vault')` to the app. `false`: "Passcode is wrong", vault unchanged. `VaultExorcisedError`: discard the handle, create a new one, clear the flag, show Setup. Cancel returns to Settings
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.8, 10.9_

  - [ ] 11.3 Implement `Settings.tsx` with Export and Erase everything only
    - Compose `ExportPanel` and `ExorcisePanel` with keyboard-reachable navigation
    - Do not render an Import action or reference any import module. The Import action is added only by the optional import tasks
    - _Requirements: 9.1, 10.1_

  - [ ] 11.4 Write tests for settings
    - File: `apps/witness/tests/unit/settings.test.tsx`
    - Export calls `exportVault` and starts a download with a neutral name
    - Exorcise: correct passcode wipes and shows Setup, wrong passcode leaves the vault unchanged, cancel leaves it unchanged, `VaultExorcisedError` yields a new handle and Setup, `unlock` is never called (spy)
    - Settings renders no Import control
    - _Requirements: 9.2, 9.3, 10.3, 10.4, 10.5, 10.6, 10.8, 10.9_

- [ ] 12. Wire the app together
  - [ ] 12.1 Implement `Log.tsx`
    - Compose `EntryForm`, `EntryList`, `IntegrityView`, and `Settings` with labelled navigation. Pass the demo flag to `IntegrityView`. All Log state lives inside this subtree, so it unmounts on Quick Exit
    - _Requirements: 4.1, 4.8, 6.2, 9.1, 10.1_

  - [ ] 12.2 Implement `main.tsx` and `App.tsx`
    - Create the `VaultHandle` with `openVault('witness-vault')` and call `hasVault` at boot. While pending, show the Calculator shell with disabled keys
    - Render `Disguise` inside `SessionProvider` with `decoyTitle="Calculator"`, `onExternalUnlock`, the Calculator or `SetupScreen` as decoy, and `Log` as the real app. Hold the `VaultHandle` in one `useState` so exorcise can swap it. Read demo mode once at mount
    - `hasVault` is authoritative over the localStorage flag. A `VaultExorcisedError` outside the exorcise flow resets to the boot sequence
    - Keep the document title "Calculator" in every screen
    - _Requirements: 1.1, 1.6, 1.8, 2.1, 2.7, 2.8, 3.2, 3.4, 3.9, 8.1, 8.2, 8.3, 10.5, 10.7_

  - [ ] 12.3 Write wiring tests
    - File: `apps/witness/tests/unit/app.test.tsx`
    - Setup shown when no vault exists, Calculator when it does. Passcode plus `=` opens the Log. A wrong passcode looks like a normal calculation
    - Quick Exit (Esc and triple-tap) returns to the Calculator, clears entries, form drafts, errors, and Integrity result, and leaves stored data intact. Passcode and `=` is required again. Exit while a field has focus saves nothing
    - Title is "Calculator" on every screen
    - _Requirements: 3.2, 3.4, 3.5, 3.9, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7_

- [ ] 13. Checkpoint - Witness app works end to end with export only
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 14. Accessibility, network, and browser tests
  - [ ] 14.1 Write axe-core accessibility tests
    - File: `apps/witness/tests/a11y/witness.a11y.test.tsx`
    - Zero violations on the Calculator, Setup Screen, Log (with at least one entry), and Integrity View (intact and broken states)
    - Check that result changes are announced through a live region, and that `prefers-reduced-motion: reduce` disables transitions
    - _Requirements: 12.1, 12.2, 12.5, 12.6, 12.7, 12.8, 12.9, 12.10_

  - [ ] 14.2 Write Playwright end-to-end tests
    - Add `apps/witness/playwright.config.ts` and `apps/witness/tests/e2e/witness.spec.ts`, run against the built app
    - Zero network requests beyond the origin's own static files across setup, unlock, and adding an entry
    - Cold open after setup shows the Calculator and none of "Witness", Setup text, or any Log element
    - Document title is "Calculator" on the Calculator, Setup, Log, and Integrity View
    - _Requirements: 11.5, 11.6, 11.7_

  - [ ] 14.3 Write static source and build checks
    - File: `apps/witness/tests/static/sourceRules.test.ts`
    - Source scan finds no forbidden network APIs, no service worker registration, no `idb` import, and no `crypto.subtle` use under `apps/witness/src`
    - Built `index.html` has the CSP tag with `default-src 'self'` and `connect-src 'none'`, relative asset URLs, no "Witness" in the title, and no manifest. Built asset file names do not contain "witness"
    - _Requirements: 1.7, 9.10, 11.1, 11.3, 11.4, 13.3, 13.6, 13.8_

- [ ] 15. Checkpoint - required scope complete
  - Ensure all tests pass, ask the user if questions arise. Run `npm run typecheck` and `npm run test` (Requirement 13.10). The required scope ships here with export only.

- [ ] 16. Import (optional, built last)
  - [ ]* 16.1 Implement `ImportPanel.tsx`
    - Labelled file input and passphrase input. Call `importVault('witness-vault', bytes, passphrase, opts)`
    - `VaultLockedError`: show "The file could not be opened" and leave the vault unchanged. `ImportConflictError`: ask for confirmation, and call again with `confirmOverwrite: true` only after the user confirms. Declining changes nothing
    - On success, replace the app's live `VaultHandle` with the returned one, unlock it with the import passphrase, set `localStorage['witness-setup-complete']` to `'1'`, and show the Log with the imported entries. Setup is skipped
    - No dependency on `ExportPanel`
    - _Requirements: 9.4, 9.5, 9.6, 9.7, 9.8, 9.10_

  - [ ]* 16.2 Add the Import action to `Settings.tsx` and `App.tsx`
    - Render `ImportPanel` and the "Import" action in Settings. Expose the handle-replacement callback from `App.tsx` that `ImportPanel` needs
    - _Requirements: 9.1, 9.7, 9.8_

  - [ ]* 16.3 Write unit tests for import
    - File: `apps/witness/tests/unit/importPanel.test.tsx`
    - `VaultLockedError` message and unchanged vault, `ImportConflictError` confirm-then-retry and decline, success path (unlock, setup flag, Setup skipped, Log shows imported entries)
    - _Requirements: 9.4, 9.5, 9.6, 9.7, 9.8_

  - [ ]* 16.4 Write property test for the export/import round trip
    - File: `apps/witness/tests/properties/exportImportRoundTrip.test.ts`, against fake-indexeddb
    - Optional because it needs `importVault` wiring from the import tasks
    - **Property 19: Export then import round-trips a valid chain**
    - **Validates: Requirements 9.9**

- [ ] 17. Final checkpoint
  - Ensure all tests pass, ask the user if questions arise. Required tasks do not depend on any optional import task.

## Notes

- Tasks marked with `*` are optional. All of them belong to the import side of Requirement 9 (9.4 to 9.9): 16.1, 16.2, 16.3, and 16.4. Top-level task 16 is not marked because the format allows `*` on sub-tasks only. Skipping its sub-tasks skips the import work as a whole. No required task depends on any of them.
- Requirements 9.1 to 9.3 and 9.10 (Export) are covered by required tasks 11.1, 11.3, and 11.4. The Import control appears in Settings only after 16.2.
- Test sub-tasks outside the import work are required because Requirement 13.9 and the crypt-style rule demand property tests for crypt-core additions, and you asked that everything except import stay required.
- Property numbers refer to the Correctness Properties in `design.md`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1"] },
    { "id": 2, "tasks": ["2.2", "3.1"] },
    { "id": 3, "tasks": ["3.2", "3.3", "4.1"] },
    { "id": 4, "tasks": ["4.2"] },
    { "id": 5, "tasks": ["5"] },
    { "id": 6, "tasks": ["6.1"] },
    { "id": 7, "tasks": ["7.1", "7.3", "8.1", "9.1"] },
    { "id": 8, "tasks": ["7.2", "7.4", "7.5", "8.2", "9.2", "9.3", "9.5"] },
    { "id": 9, "tasks": ["9.4", "10.1"] },
    { "id": 10, "tasks": ["10.2", "10.3", "11.1", "11.2"] },
    { "id": 11, "tasks": ["10.4", "11.3"] },
    { "id": 12, "tasks": ["11.4", "12.1"] },
    { "id": 13, "tasks": ["12.2"] },
    { "id": 14, "tasks": ["12.3"] },
    { "id": 15, "tasks": ["13"] },
    { "id": 16, "tasks": ["14.1", "14.2", "14.3"] },
    { "id": 17, "tasks": ["15"] },
    { "id": 18, "tasks": ["16.1"] },
    { "id": 19, "tasks": ["16.2"] },
    { "id": 20, "tasks": ["16.3", "16.4"] },
    { "id": 21, "tasks": ["17"] }
  ]
}
```
