# Requirements Document

## Introduction

Witness is a ghost app in `apps/witness` for a person who documents abuse or harassment and cannot risk the log being found. It opens as a working calculator. A passcode typed on the calculator followed by `=` opens a tamper-evident, encrypted incident log. Every log entry is linked to the previous entry by a SHA-256 hash chain, so later edits, deletions in the middle of the log, and reordering are detectable. The app is a static Vite + React + TypeScript (strict) site that is built only on `@crypt/core` and never uses the network.

This feature also adds a small `hashChain` helper to `@crypt/core` (`skeleton/packages/crypt-core`), because apps must not call WebCrypto directly. The app follows the workspace steering rules: no-network, ghost-ui, crypt-style and a11y.

Findings from reviewing the existing `@crypt/core` code that shape these requirements:

- `VaultHandle.state` is `empty` on every page load, and `unlock()` on a database with no salt creates a new vault with whatever passphrase is given. The app therefore needs a way to tell "setup completed" from "never set up" without ever creating a vault by accident (Requirement 3).
- `Disguise` reveals the real app only through its own gesture and a passphrase dialog. Witness needs the passcode typed on the calculator keys followed by `=` to be the unlock path, so `Disguise` or its use must be extended minimally (Requirement 3).
- `VaultHandle.list()` returns records sorted by record id, not by creation order. The log needs its own sequence number in each record to order entries.
- `vault.unlock()` cannot confirm a Passcode on an already unlocked Vault. It derives and registers a key, overwrites `session.key`, and then `applyTransition('unlock')` throws `VaultLockedError` because `unlocked` is not an allowed from-state. A correct Passcode would read as wrong, Exorcise could never run, and a second key reference would leak. The Exorcise confirmation therefore uses a new `verifyPassphrase` method (Requirements 10 and 14).
- A hash chain cannot detect deletion of the newest entry, because no later entry exists to expose the gap. This limit is stated in Requirement 6 and Requirement 7.

## Glossary

- **Witness**: The ghost app in `apps/witness` described by this document.
- **Calculator**: The decoy user interface with digits, `+`, `-`, `×`, `÷`, `=` and clear.
- **Passcode**: A string of at least 6 decimal digits chosen at setup. The Passcode is the passphrase passed to `@crypt/core` to derive the encryption key.
- **Vault**: The encrypted IndexedDB store managed through the `@crypt/core` `VaultHandle`.
- **Log**: The real Witness user interface shown after unlock. It contains the entry form, the entry list, the Integrity View and settings.
- **Entry**: One log record with a sequence number, a timestamp, a description of what happened, an optional location note, and a hash.
- **Entry_Content**: The Entry fields that feed the hash: sequence number, timestamp, description and location note. The Entry_Content excludes the hash itself.
- **Genesis_Hash**: The fixed constant used as the previous hash for the first Entry.
- **Hash_Chain**: The sequence of Entries in which each Entry hash is the SHA-256 of that Entry's Entry_Content combined with the previous Entry's stored hash.
- **Hash_Chain_Helper**: The new `@crypt/core` module exposing `computeEntryHash` and `verifyChain`.
- **Integrity_View**: The Log screen that reports "Chain intact" or the first broken Entry.
- **Demo_Mode**: The state in which the page URL contains the query parameter `demo=1`.
- **Quick_Exit**: The `@crypt/core` `QuickExit` component, triggered by the Esc key or three taps in quick succession.
- **Setup_Screen**: The first-run screen where the Passcode is chosen.
- **verifyPassphrase**: The new `VaultHandle` method `verifyPassphrase(passphrase): Promise<boolean>` that checks a passphrase against the stored salt and verifier without changing the session.
- **Exorcise**: The `@crypt/core` full-wipe operation that deletes the Vault database and releases all keys and plaintext references.
- **Export_File**: One encrypted file produced by `exportVault`.
- **CSP_Tag**: The `<meta http-equiv="Content-Security-Policy">` element in the production `index.html`.
- **Axe_Audit**: An automated accessibility check using axe-core.

## Requirements

### Requirement 1: Calculator Decoy

**User Story:** As a person documenting abuse, I want the app to open as a working calculator, so that anyone looking at my device sees an ordinary tool.

#### Acceptance Criteria

1. WHEN Witness is opened after setup is complete, THE Witness SHALL display only the Calculator.
2. THE Calculator SHALL provide the digit keys 0 to 9, a decimal point key, the operator keys `+`, `-`, `×` and `÷`, an `=` key and a clear key.
3. WHEN the user enters a valid arithmetic expression and activates `=`, THE Calculator SHALL display the arithmetic result of that expression.
4. IF the user activates `=` on an expression that has no defined result, such as division by zero, THEN THE Calculator SHALL display the text "Error" and remain usable after the user activates the clear key.
5. WHEN the user activates the clear key, THE Calculator SHALL reset the displayed expression and result to 0.
6. THE Witness SHALL set the document title to "Calculator" in every screen and every mode.
7. THE Witness SHALL contain no visible text, accessible name, icon, manifest field, or page metadata that includes the word "Witness" or describes incident logging.
8. THE Witness SHALL render the Calculator through the `@crypt/core` `Disguise` component inside a `SessionProvider`.

### Requirement 2: First-Run Setup

**User Story:** As a new user, I want to choose a passcode once and be told how to open the log, so that I can use the app without any later hint on screen.

#### Acceptance Criteria

1. WHEN Witness is opened and no completed setup exists, THE Witness SHALL display the Setup_Screen.
2. THE Setup_Screen SHALL provide a labelled input for the Passcode and a labelled input to confirm the Passcode.
3. IF the entered Passcode contains fewer than 6 characters or contains any character other than the digits 0 to 9, THEN THE Setup_Screen SHALL reject the Passcode and display a text message stating the rule that was broken.
4. IF the Passcode and the confirmation differ, THEN THE Setup_Screen SHALL reject the Passcode and display a text message stating that the entries differ.
5. THE Setup_Screen SHALL accept a Passcode of any length of 6 digits or more.
6. THE Setup_Screen SHALL explain once that the user opens the log by typing the Passcode and then `=` on the calculator, that no recovery exists for a lost Passcode, and that exporting the vault is the backup.
7. WHEN a valid Passcode is confirmed, THE Witness SHALL create the Vault by calling `unlock` with the Passcode, record that setup is complete, and display the Calculator.
8. WHILE setup is complete, THE Witness SHALL NOT display the Setup_Screen or any text from it.

### Requirement 3: Passcode Unlock on the Calculator

**User Story:** As a user, I want to open the log by typing my passcode and pressing equals, so that the gesture looks like a normal calculation.

#### Acceptance Criteria

1. THE `@crypt/core` package SHALL expose a function that reports whether a Vault database with stored key material exists for a given database name, without creating one and without decrypting anything.
2. WHEN Witness starts, THE Witness SHALL use that function to choose between the Setup_Screen and the Calculator.
3. WHEN the Calculator display shows only digits, the display holds at least 6 digits, and the user activates `=`, THE Witness SHALL call `vault.unlock` with the displayed digits as the Passcode.
4. WHEN `vault.unlock` succeeds, THE Witness SHALL display the Log.
5. IF `vault.unlock` fails after a call made under criterion 3, THEN THE Calculator SHALL display the ordinary result of the entered digits, with no error text, no hint, no delay beyond the unlock attempt, and no change in layout compared with a normal calculation.
6. IF the Calculator display contains an operator or a decimal point when the user activates `=`, THEN THE Witness SHALL evaluate it as a normal calculation without calling `vault.unlock`.
7. WHILE the vault does not exist because setup is incomplete, THE Witness SHALL NOT call `vault.unlock` from the Calculator.
8. THE `Disguise` component or its props SHALL be extended so that the Calculator can request the transition to the real app after a successful unlock, while keeping `Disguise`'s existing behavior for current callers unchanged.
9. THE Witness SHALL keep the document title equal to "Calculator" while the Log is displayed.
10. IF the Calculator display shows only digits and holds fewer than 6 digits when the user activates `=`, THEN THE Witness SHALL evaluate it as a normal calculation, without calling `vault.unlock` and without any delay compared with a normal calculation.

### Requirement 4: Log Entries

**User Story:** As a person documenting incidents, I want to record what happened with a time and optional place, so that I have a dated account.

#### Acceptance Criteria

1. THE Log SHALL provide a form with a labelled timestamp input, a labelled description input and a labelled optional location note input.
2. WHEN the entry form is shown, THE Log SHALL set the timestamp input to the current date and time and allow the user to change it.
3. WHEN the user submits the form with a valid timestamp and a non-empty description, THE Log SHALL append one Entry to the Hash_Chain and store it in the Vault.
4. IF the description is empty or contains only whitespace, THEN THE Log SHALL reject the submission and display a text message that the description is required.
5. IF the timestamp is missing or is not a valid date and time, THEN THE Log SHALL reject the submission and display a text message that the timestamp is invalid.
6. WHEN the user submits the form without a location note, THE Log SHALL store the Entry with an empty location note.
7. WHEN an Entry is stored, THE Log SHALL assign it a sequence number one greater than the highest existing sequence number, starting at 1.
8. THE Log SHALL list Entries newest first by sequence number, showing timestamp, description and location note for each Entry.
9. WHEN an Entry is stored, THE Log SHALL clear the entry form and reset the timestamp input to the current date and time.
10. IF storing an Entry fails, THEN THE Log SHALL keep the entered form values and display a text message that the entry was not saved.

### Requirement 5: Hash Chain Helper in crypt-core

**User Story:** As an app developer, I want a tested hash chain helper in `@crypt/core`, so that apps never call WebCrypto directly.

#### Acceptance Criteria

1. THE Hash_Chain_Helper SHALL export `computeEntryHash`, which returns the SHA-256 digest, as a lowercase hexadecimal string, of the canonical encoding of an Entry_Content together with a previous hash.
2. THE Hash_Chain_Helper SHALL use a canonical encoding in which two different pairs of (Entry_Content, previous hash) always produce different encoded bytes.
3. THE Hash_Chain_Helper SHALL export `verifyChain`, which accepts an ordered list of Entries and returns the zero-based index of the first Entry whose stored hash differs from `computeEntryHash` of its Entry_Content and the previous Entry's stored hash, or `null` when no Entry differs.
4. THE Hash_Chain_Helper SHALL use the Genesis_Hash as the previous hash of the Entry at index 0.
5. THE Hash_Chain_Helper SHALL export the Genesis_Hash constant.
6. THE `@crypt/core` index SHALL export `computeEntryHash`, `verifyChain` and the Genesis_Hash so that apps import them from `@crypt/core`.
7. FOR ALL chains built by applying `computeEntryHash` in order starting from the Genesis_Hash, THE Hash_Chain_Helper SHALL return `null` from `verifyChain` (untouched-chain property).
8. FOR ALL valid chains and every index `i`, WHEN any field of the Entry_Content at index `i` is changed, THE Hash_Chain_Helper SHALL return `i` from `verifyChain` (modification property).
9. FOR ALL valid chains of at least 2 Entries and every index `i` other than the last, WHEN the Entry at index `i` is removed, THE Hash_Chain_Helper SHALL return `i` from `verifyChain` (deletion property).
10. FOR ALL valid chains of distinct Entries and every pair of indices `i < j`, WHEN the Entries at `i` and `j` are swapped, THE Hash_Chain_Helper SHALL return `i` from `verifyChain` (reorder property).
11. FOR ALL valid chains and every index `i`, WHEN only the stored hash at index `i` is replaced by a different value, THE Hash_Chain_Helper SHALL return `i` from `verifyChain`.
12. FOR ALL inputs, `computeEntryHash` SHALL return the same value when called twice with equal arguments (determinism).
13. THE Hash_Chain_Helper SHALL have fast-check property tests for `computeEntryHash` and `verifyChain` covering Requirements 5.7 to 5.12, including empty strings and non-ASCII text in Entry_Content fields.
14. THE Hash_Chain_Helper SHALL be implemented inside `skeleton/packages/crypt-core` and be the only code that calls WebCrypto for hashing.

### Requirement 6: Chain Linking and Integrity View

**User Story:** As a user who may need to show the log to a third party, I want to see whether any entry was altered, so that I can demonstrate the log was not edited afterwards.

#### Acceptance Criteria

1. WHEN the Log stores an Entry, THE Log SHALL store the hash returned by `computeEntryHash` for that Entry's Entry_Content and the stored hash of the Entry with the next lower sequence number, or the Genesis_Hash for sequence number 1.
2. THE Log SHALL provide a navigable control that opens the Integrity_View.
3. WHEN the Integrity_View opens, THE Integrity_View SHALL load all Entries from the Vault, order them by sequence number, and call `verifyChain`.
4. WHEN `verifyChain` returns `null`, THE Integrity_View SHALL display the text "Chain intact".
5. WHEN `verifyChain` returns an index, THE Integrity_View SHALL display the sequence number, timestamp and description of the Entry at that index and a text statement that this Entry is the first broken link.
6. WHEN Entries are loaded for verification and a sequence number is missing or duplicated, THE Integrity_View SHALL report the first Entry at or after the irregularity as broken.
7. THE Integrity_View SHALL convey the intact and broken results with text, not with color alone.
8. THE Integrity_View SHALL state that deletion of the newest Entry cannot be detected by the chain alone and that an earlier Export_File can be compared to detect it.

### Requirement 7: Demo Tampering

**User Story:** As a presenter, I want to simulate tampering, so that I can show the integrity check working.

#### Acceptance Criteria

1. WHERE Demo_Mode is active, THE Integrity_View SHALL display a "Simulate tampering" button.
2. WHILE Demo_Mode is not active, THE Witness SHALL NOT render the "Simulate tampering" button and SHALL NOT expose any code path in the rendered interface that edits a stored Entry.
3. WHEN the user activates "Simulate tampering" and at least 2 Entries exist, THE Integrity_View SHALL change the stored description of one Entry that is not the newest Entry, leave its stored hash unchanged, write the change to the Vault, and re-run verification.
4. WHEN the simulated tampering has been applied, THE Integrity_View SHALL display the sequence number of the changed Entry as the first broken link.
5. IF fewer than 2 Entries exist, THEN THE Integrity_View SHALL disable the "Simulate tampering" button and display a text message that at least 2 entries are needed.
6. THE Witness SHALL treat Demo_Mode as active only when the URL query parameter `demo` equals `1`.

### Requirement 8: Quick Exit

**User Story:** As a user under observation, I want one action that hides the log immediately, so that I am not caught with it open.

#### Acceptance Criteria

1. WHILE the Log is displayed, THE Witness SHALL render the `@crypt/core` `QuickExit` component.
2. WHEN the user presses the Esc key while the Log is displayed, THE Witness SHALL lock the Vault and display the Calculator in the same interaction.
3. WHEN the user taps three times in quick succession anywhere while the Log is displayed, THE Witness SHALL lock the Vault and display the Calculator in the same interaction.
4. WHEN Quick_Exit is triggered, THE Witness SHALL clear every Entry, form value, error message and Integrity_View result from the rendered output and from component state.
5. WHEN Quick_Exit is triggered, THE Witness SHALL leave the Vault data on disk intact.
6. WHEN Quick_Exit has returned to the Calculator, THE Witness SHALL require the Passcode and `=` again to display the Log.
7. WHEN Quick_Exit is triggered while a form field in the Log has focus, THE Witness SHALL complete the exit without saving partially entered form data.

### Requirement 9: Export and Import

**User Story:** As a user, I want an encrypted backup I can restore on another device, so that I do not lose my record if this device is lost.

#### Acceptance Criteria

1. THE Log settings SHALL provide an "Export" action and an "Import" action.
2. WHEN the user activates "Export" and enters a passphrase in a labelled input, THE Witness SHALL call `exportVault` and offer the resulting bytes as one downloadable file generated locally.
3. THE Witness SHALL name the downloaded file with a neutral name that does not include "Witness" or a description of its contents.
4. WHEN the user activates "Import", selects a file, and enters its passphrase in a labelled input, THE Witness SHALL call `importVault` for the Witness database name.
5. IF `importVault` throws a `VaultLockedError`, THEN THE Witness SHALL display a text message that the file could not be opened and leave the existing Vault unchanged.
6. IF `importVault` throws an `ImportConflictError`, THEN THE Witness SHALL ask the user to confirm replacing the existing Vault and call `importVault` with `confirmOverwrite` set to true only after the user confirms.
7. WHEN an import succeeds, THE Witness SHALL unlock the returned Vault with the import passphrase, mark setup as complete, and display the Log with the imported Entries.
8. WHEN an import succeeds on a device where setup was not complete, THE Witness SHALL skip the Setup_Screen.
9. FOR ALL Vaults with a valid Hash_Chain, exporting and then importing SHALL produce a Vault in which `verifyChain` returns `null` (round-trip property).
10. THE Witness SHALL call `exportVault` and `importVault` only through `@crypt/core` and SHALL NOT read or write IndexedDB or call WebCrypto directly.

### Requirement 10: Exorcise

**User Story:** As a user in danger, I want to wipe everything, so that no trace of the log or the app setup remains.

#### Acceptance Criteria

1. THE Log settings SHALL provide an "Erase everything" action.
2. WHEN the user activates "Erase everything", THE Witness SHALL ask the user to type the Passcode in a labelled input before proceeding.
3. WHEN the user submits a Passcode and `vault.verifyPassphrase` returns true for it, THE Witness SHALL call `vault.exorcise`, clear the setup-complete record, and display the Setup_Screen.
4. IF `vault.verifyPassphrase` returns false for the typed Passcode, THEN THE Witness SHALL display a text message that the Passcode is wrong and leave the Vault unchanged.
5. WHEN Exorcise completes, THE Witness SHALL hold no Entry data, key reference or stored setup-complete record, and SHALL create a new `VaultHandle` for the next setup.
6. WHEN the user cancels the confirmation, THE Witness SHALL leave the Vault unchanged and return to the settings.
7. WHEN Exorcise completes, THE Witness SHALL leave the document title as "Calculator".
8. THE Witness SHALL confirm the Passcode for Exorcise only through `vault.verifyPassphrase` and SHALL NOT call `vault.unlock` for that confirmation.
9. IF `vault.verifyPassphrase` throws `VaultExorcisedError`, THEN THE Witness SHALL discard the exhausted `VaultHandle`, create a new `VaultHandle`, and display the Setup_Screen.

### Requirement 11: Zero Network and Content Security Policy

**User Story:** As a user, I want a guarantee that no data leaves my device, so that nothing about my log can be intercepted or leaked.

#### Acceptance Criteria

1. THE production build of Witness SHALL include a CSP_Tag whose policy contains `default-src 'self'` and `connect-src 'none'`.
2. WHILE the Vite dev server is running, THE Witness SHALL NOT require the CSP_Tag, so that hot module replacement works.
3. THE Witness source under `apps/witness` SHALL NOT use `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` or `navigator.sendBeacon`, analytics or telemetry SDKs, remote fonts, or any script or image whose URL is outside the origin.
4. THE Witness SHALL NOT register a service worker.
5. A Playwright test SHALL load the built application, unlock the Log with the Passcode on the Calculator, add an Entry, and assert that the browser issued zero network requests other than loads of the built page's own static files from the origin it was served from.
6. A Playwright test SHALL assert that a cold open of the built application after setup shows the Calculator and contains none of: the word "Witness", the Setup_Screen text, and any Log element.
7. A Playwright test SHALL assert that the document title is "Calculator" on the Calculator, the Setup_Screen, the Log and the Integrity_View.

### Requirement 12: Accessibility

**User Story:** As a user with a disability, I want the calculator and the log to be fully usable, so that the decoy does not draw attention by being hard to use and the log is usable by me.

#### Acceptance Criteria

1. THE Witness SHALL make every interactive control reachable and operable by keyboard with a visible focus indicator.
2. THE Witness SHALL associate every input with a programmatic label.
3. THE Witness SHALL give all text a contrast ratio of at least 4.5:1 against its background.
4. THE Witness SHALL give every touch target a size of at least 44 by 44 CSS pixels.
5. THE Witness SHALL convey every status, error and result with text or an icon in addition to any color.
6. WHERE the user agent reports `prefers-reduced-motion: reduce`, THE Witness SHALL disable all transitions and animations.
7. WHEN an Axe_Audit runs on the Calculator, THE Witness SHALL produce 0 violations.
8. WHEN an Axe_Audit runs on the Log, THE Witness SHALL produce 0 violations.
9. WHEN an Axe_Audit runs on the Integrity_View, THE Witness SHALL produce 0 violations.
10. WHEN the Integrity_View changes its result after a verification or after simulated tampering, THE Witness SHALL announce the new result to assistive technology through a live region.

### Requirement 13: Project Structure, Code Style and Static Deploy

**User Story:** As a maintainer, I want Witness built to the workspace conventions and deployable as static files, so that it can be hosted anywhere and reviewed easily.

#### Acceptance Criteria

1. THE Witness SHALL live in `apps/witness` as an npm workspace that depends on `@crypt/core`.
2. THE Witness SHALL use Vite, React and TypeScript with `strict` enabled, and SHALL use Vitest, fast-check and axe-core for its unit and accessibility tests and Playwright for its browser tests.
3. THE Witness SHALL import only from `@crypt/core` for storage, encryption, hashing, export, import, wipe, disguise and quick exit, and SHALL NOT import `idb` or call `crypto.subtle` directly.
4. THE Witness SHALL add no runtime or development dependency beyond those already present in the workspace, Playwright, `@vitejs/plugin-react` and Vite, and SHALL ask the user before adding any other dependency.
5. THE Witness SHALL configure Vite with `base` set to `"./"` and the build output directory set to `apps/witness/dist`.
6. WHEN the user opens the built `index.html` from any path on a static file host, THE Witness SHALL load all of its assets using relative URLs.
7. THE Witness SHALL use descriptive source file names and keep each source file focused on one responsibility.
8. THE Witness SHALL NOT include the word "Witness" in the page title, the `index.html` content visible to the user, the web manifest, or the built asset file names.
9. THE `@crypt/core` additions made for this feature SHALL each have a fast-check property test.
10. THE workspace SHALL pass `npm run typecheck` and `npm run test` after the feature is added.

### Requirement 14: Passphrase Verification in crypt-core

**User Story:** As an app developer, I want to check a passphrase on an unlocked vault without changing the session, so that destructive actions can ask for the passcode again safely.

#### Acceptance Criteria

1. THE `VaultHandle` interface in `skeleton/packages/crypt-core` SHALL expose `verifyPassphrase(passphrase: string): Promise<boolean>`, and THE `@crypt/core` index SHALL keep exporting `VaultHandle` so apps can call it.
2. WHEN `verifyPassphrase` is called, THE VaultHandle SHALL read the stored salt, derive a key from the passphrase and that salt with the vault's PBKDF2 iteration count, and attempt to decrypt the stored verifier with that key.
3. WHEN the verifier decrypts to the expected verifier plaintext, THE VaultHandle SHALL resolve `verifyPassphrase` with true.
4. IF the passphrase is wrong, the salt or verifier is missing, or any derivation or decryption step fails, THEN THE VaultHandle SHALL resolve `verifyPassphrase` with false.
5. IF the vault state is `exorcised` when `verifyPassphrase` is called or becomes `exorcised` before it resolves, THEN THE VaultHandle SHALL throw `VaultExorcisedError`.
6. THE VaultHandle SHALL leave `state` and `session.key` unchanged by `verifyPassphrase`, in every state except `exorcised`.
7. THE VaultHandle SHALL NOT register the derived key or any plaintext with the reference tracker during `verifyPassphrase`, and SHALL drop the derived key reference before `verifyPassphrase` resolves.
8. THE VaultHandle SHALL NOT write to the salt, verifier or record stores during `verifyPassphrase`.
9. FOR ALL passphrases equal to the one used to create the vault, `verifyPassphrase` SHALL resolve with true and leave `state` and `session.key` unchanged (fast-check property).
10. FOR ALL passphrases different from the one used to create the vault, including empty strings and non-ASCII text, `verifyPassphrase` SHALL resolve with false and leave `state` and `session.key` unchanged (fast-check property).
11. THE `verifyPassphrase` property tests SHALL run against vaults in the `unlocked` and `locked` states, and SHALL assert that the reference tracker holds the same set of live references before and after the call.
