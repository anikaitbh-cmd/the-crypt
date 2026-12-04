# Requirements Document

## Introduction

The cycle-app is a ghost app in the workspace. It opens as a fully working weather decoy. A secret gesture and a passphrase open a hidden daily log with a month calendar. The log records, per calendar date, a flow level, a mood rating, and an optional set of symptoms. All hidden data is encrypted at rest through crypt-core and never leaves the device.

The app follows the structure and build configuration of `apps/witness`. It reuses the crypt-core exports `hasVault`, `VaultHandle.verifyPassphrase`, `Disguise` (including `onExternalUnlock`), and `QuickExit`. It adds no new dependencies.

Findings from the codebase that shape these requirements:

- `VaultHandle.put(record)` uses the `id` field of the record when present and otherwise assigns a random UUID. crypt-core stores record ids in plaintext in IndexedDB (`StoredRecord { id, iv, ciphertext }`), so a date used as the id would reveal which days were logged without the Passphrase. Cycle_App therefore lets `put` assign the default random id and keeps the date only inside the encrypted record. To keep one Day_Record per date, Cycle_App calls `Vault_Handle.list()`, finds the Day_Record whose decrypted date matches, and updates that id (Requirement 6).
- `VaultHandle.delete(id)` and `VaultHandle.exorcise()` exist. Only `exorcise()` is exposed to the user (Requirement 8).
- The `Disguise` component accepts `onExternalUnlock` so a decoy that has already unlocked the vault can request the unlocked mode.
- The witness Vite config injects the Content-Security-Policy only at build time, sets `base: './'`, and sets `modulePreload: { polyfill: false }`. This app copies that configuration.

## Glossary

- **Weather_App**: The decoy half of the cycle-app, a static single-city weather forecast.
- **Log_App**: The hidden half of the cycle-app, containing the day log, the month calendar, and the erase control.
- **Cycle_App**: The whole application, consisting of Weather_App and Log_App.
- **Vault**: The encrypted IndexedDB store managed by crypt-core and accessed only through a `VaultHandle`.
- **Vault_Handle**: The crypt-core `VaultHandle` object used by Cycle_App.
- **Passphrase**: The secret string that derives the Vault encryption key.
- **Temperature_Display**: The element in Weather_App that shows the current temperature.
- **Search_Field**: The labelled text input that appears in Weather_App after the Reveal_Gesture.
- **Reveal_Gesture**: A press on Temperature_Display held continuously for at least 800 ms.
- **No_Results_Message**: The text "No results" shown in Weather_App.
- **Quick_Exit**: The action triggered by the Esc key or by three taps in quick succession, which returns the user to Weather_App.
- **Day_Record**: One stored entry for one calendar date, holding the Date_Key, a Flow_Level, a Mood_Rating, and a Symptom_Set inside the encrypted record content.
- **Date_Key**: A calendar date in the form YYYY-MM-DD, stored only inside the encrypted content of a Day_Record.
- **Record_Id**: The plaintext `id` field of a stored record in the Vault, assigned by `Vault_Handle.put` as a random identifier.
- **Date_String**: Any text that encodes a calendar date, including the forms YYYY-MM-DD, YYYYMMDD, YYYY/MM/DD, and a Unix timestamp of a date.
- **Flow_Level**: One of `none`, `light`, `medium`, `heavy`.
- **Mood_Rating**: An integer from 1 to 5.
- **Symptom**: One of `cramps`, `headache`, `bloating`, `fatigue`, `acne`, `tender`.
- **Symptom_Set**: An array of unique Symptom values stored in a Day_Record, which may be empty.
- **Month_Grid**: The calendar view of one month, arranged by weekday.
- **Day_Marker**: A visual indicator in Month_Grid that a Day_Record exists for a date, which also carries a text alternative.
- **Setup_Screen**: The first-run screen in Log_App where the user creates the Passphrase.
- **Erase_Control**: The control labelled "Erase everything" that wipes the Vault.
- **Forbidden_Terms**: The words "cycle", "period", and "menstrual", matched case-insensitively.
- **Decoy_Title**: The string "Weather".
- **Neutral_Name**: A name that gives no hint of Log_App's purpose, for example `wx-cache`.
- **Build_Output**: Every file in the `dist` directory produced by the production build.

## Requirements

### Requirement 1: Decoy weather forecast

**User Story:** As a user, I want the app to open as an ordinary weather app, so that anyone looking at my device sees nothing unusual.

#### Acceptance Criteria

1. WHEN Cycle_App is opened and no unlock has occurred in the session, THE Weather_App SHALL display the Temperature_Display and a list of 7 daily forecasts for one fixed city.
2. THE Weather_App SHALL render each daily forecast with a weekday name, a condition description, and a high and low temperature.
3. THE Weather_App SHALL use static data bundled with Cycle_App for all forecast values.
4. WHEN Cycle_App is opened, THE Cycle_App SHALL display Weather_App and SHALL NOT display any Log_App element.
5. THE Weather_App SHALL contain no visible text that matches a Forbidden_Term.

### Requirement 2: Hidden search reveal

**User Story:** As a user, I want the weather app to have no working search, so that the app makes no network request and has no search behaviour to reveal.

#### Acceptance Criteria

1. WHEN Cycle_App is opened, THE Weather_App SHALL display no Search_Field.
2. WHEN the user performs the Reveal_Gesture, THE Weather_App SHALL display the Search_Field with an associated visible label.
3. WHEN the user presses Temperature_Display for less than 800 ms, THE Weather_App SHALL keep the Search_Field hidden.
4. WHEN the user submits text in the Search_Field that is not the Passphrase, THE Weather_App SHALL display the No_Results_Message.
5. WHEN the user submits text in the Search_Field and no Vault exists, THE Weather_App SHALL display the No_Results_Message.
6. THE Weather_App SHALL produce the same No_Results_Message and the same visible layout for every submission that is not the Passphrase, whether or not a Vault exists.
7. WHERE the user uses a keyboard, THE Weather_App SHALL provide a keyboard alternative to the Reveal_Gesture that holds Enter or Space on Temperature_Display for at least 800 ms.

### Requirement 3: First-run setup

**User Story:** As a first-time user, I want to create a passphrase and understand how access works, so that I can protect my log and know what happens if I forget it.

#### Acceptance Criteria

1. WHEN the user submits text in the Search_Field and `hasVault` reports no Vault, THE Weather_App SHALL display the No_Results_Message and SHALL NOT start setup.
2. WHEN the user performs the Reveal_Gesture and `hasVault` reports no Vault, THE Weather_App SHALL display the Search_Field and SHALL provide a labelled entry point to the Setup_Screen reachable only after the Reveal_Gesture.
3. THE Setup_Screen SHALL require a Passphrase of at least 8 characters.
4. THE Setup_Screen SHALL require a confirmation field whose value equals the Passphrase before creating the Vault.
5. IF the Passphrase is shorter than 8 characters or the confirmation differs from the Passphrase, THEN THE Setup_Screen SHALL display an error message in text and SHALL NOT create the Vault.
6. THE Setup_Screen SHALL display a one-time explanation stating that the Log_App opens by long-pressing the temperature and entering the Passphrase in the search field, and that the Passphrase cannot be recovered.
7. THE Setup_Screen SHALL require the user to acknowledge the explanation before creating the Vault.
8. WHEN the Vault has been created, THE Cycle_App SHALL call `lock()` on the Vault_Handle and SHALL return to Weather_App.
9. WHEN the Vault has been created, THE Cycle_App SHALL NOT display the explanation again in any later session.

### Requirement 4: Unlock

**User Story:** As a user, I want only the correct passphrase to open the hidden log, so that nobody else can read it.

#### Acceptance Criteria

1. WHEN the user submits the Passphrase in the Search_Field and a Vault exists, THE Cycle_App SHALL unlock the Vault through the Vault_Handle.
2. WHEN the Vault is unlocked, THE Cycle_App SHALL display Log_App.
3. IF the submitted text fails Vault unlock, THEN THE Weather_App SHALL display the No_Results_Message.
4. THE Cycle_App SHALL use the crypt-core `Disguise` component with its required `gesture` prop set to a spare key-sequence gesture and with `onExternalUnlock`, so that Log_App is displayed when the Weather_App has already unlocked the Vault.
5. THE Cycle_App SHALL use `hasVault` to decide whether a Vault exists.
6. WHILE the Vault is locked, THE Cycle_App SHALL expose no Day_Record content in the DOM.

### Requirement 5: Quick exit

**User Story:** As a user, I want to leave the hidden log instantly, so that I can hide it if someone approaches.

#### Acceptance Criteria

1. WHEN the user presses the Esc key, THE Cycle_App SHALL perform Quick_Exit.
2. WHEN the user taps three times in quick succession, THE Cycle_App SHALL perform Quick_Exit.
3. WHEN Quick_Exit is performed, THE Cycle_App SHALL call `lock()` on the Vault_Handle.
4. WHEN Quick_Exit is performed, THE Cycle_App SHALL display Weather_App with the Search_Field hidden and with all Log_App state cleared from the DOM.
5. THE Cycle_App SHALL use the crypt-core `QuickExit` component to implement Quick_Exit.

### Requirement 6: Day logging

**User Story:** As a user, I want to log flow and mood for a day, so that I can track how I feel over time.

#### Acceptance Criteria

1. THE Log_App SHALL provide a day entry form with a date field, a Flow_Level selector, and a Mood_Rating selector, each with an associated visible label.
2. WHEN the day entry form opens for a date, THE Log_App SHALL preselect the Flow_Level `none`.
3. THE Log_App SHALL offer the Mood_Rating values 1, 2, 3, 4, and 5 and SHALL preselect none of them.
4. IF the user saves the form without a Mood_Rating, THEN THE Log_App SHALL display an error message in text and SHALL NOT write a Day_Record.
5. WHEN the user saves the form with a Mood_Rating, THE Log_App SHALL write one Day_Record through `Vault_Handle.put` that contains the Date_Key inside the encrypted record content.
6. WHEN the user saves a Day_Record, THE Log_App SHALL call `Vault_Handle.list()` and SHALL search the decrypted records for one whose Date_Key equals the saved Date_Key.
7. WHEN the search finds a Day_Record with the saved Date_Key, THE Log_App SHALL call `Vault_Handle.put` with the Record_Id of that Day_Record, so that the Vault contains exactly one Day_Record for that Date_Key.
8. WHEN the search finds no Day_Record with the saved Date_Key, THE Log_App SHALL call `Vault_Handle.put` without an `id` field, so that `Vault_Handle.put` assigns a random Record_Id.
9. THE Log_App SHALL ensure that no Record_Id contains a Date_String.
10. WHEN the user opens a date that has a Day_Record, THE Log_App SHALL show the stored Flow_Level and Mood_Rating in the form.
11. IF the date is after today's local date, THEN THE Log_App SHALL disable that date for selection and SHALL NOT write a Day_Record for it.
12. WHEN a Day_Record is saved, THE Log_App SHALL show a text confirmation.
13. THE Log_App SHALL provide in the day entry form a multi-select control of one labelled checkbox for each Symptom, namely `cramps`, `headache`, `bloating`, `fatigue`, `acne`, and `tender`.
14. WHEN the day entry form opens for a date that has no Day_Record, THE Log_App SHALL leave every Symptom checkbox unchecked.
15. WHEN the day entry form opens for a date that has a Day_Record, THE Log_App SHALL check exactly the Symptom checkboxes whose values are in the stored Symptom_Set.
16. WHEN the user saves the form with a Mood_Rating and with zero Symptom checkboxes checked, THE Log_App SHALL write the Day_Record with an empty Symptom_Set.
17. WHEN the user saves the form with a Mood_Rating, THE Log_App SHALL store the Symptom_Set, containing each checked Symptom exactly once, inside the encrypted content of the Day_Record.

### Requirement 7: Month calendar

**User Story:** As a user, I want a month calendar, so that I can see which days I have logged.

#### Acceptance Criteria

1. THE Log_App SHALL display Month_Grid for the current month on opening.
2. THE Month_Grid SHALL contain exactly one cell for each day of the displayed month, placed under the correct weekday column, including February in leap years and in non-leap years.
3. WHEN the user chooses the previous-month or next-month control, THE Log_App SHALL display Month_Grid for the adjacent month.
4. WHEN a Day_Record exists for a date in the displayed month, THE Month_Grid SHALL show a Day_Marker on that date.
5. WHEN no Day_Record exists for a date, THE Month_Grid SHALL show no marker on that date.
6. WHEN the user selects a date cell that is not in the future, THE Log_App SHALL open the day entry form for that date.
7. THE Month_Grid SHALL disable every date cell after today's local date.
8. THE Log_App SHALL expose each Day_Marker with a text alternative stating the stored Flow_Level and Mood_Rating, so that meaning is not conveyed by color alone.
9. WHEN a Day_Record has a non-empty Symptom_Set, THE Log_App SHALL include the name of each stored Symptom as text in the text alternative of that Day_Marker.

### Requirement 8: Erase everything

**User Story:** As a user, I want to erase everything with confirmation, so that I can destroy my data on purpose and not by accident.

#### Acceptance Criteria

1. THE Log_App SHALL provide the Erase_Control labelled "Erase everything".
2. THE Log_App SHALL provide no control that deletes a single Day_Record.
3. WHEN the user activates the Erase_Control, THE Log_App SHALL ask the user to enter the Passphrase.
4. WHEN the user enters a Passphrase that `Vault_Handle.verifyPassphrase` accepts, THE Log_App SHALL call `Vault_Handle.exorcise()` and SHALL then display Weather_App.
5. IF `Vault_Handle.verifyPassphrase` rejects the entered Passphrase, THEN THE Log_App SHALL display an error message in text and SHALL leave the Vault unchanged.
6. WHEN the Vault has been erased, THE Weather_App SHALL treat a later Search_Field submission as a submission with no Vault, per Requirement 3.

### Requirement 9: No revealing traces

**User Story:** As a user, I want the app to leave no hint of its purpose, so that inspecting the device or the files reveals only a weather app.

#### Acceptance Criteria

1. THE Cycle_App SHALL contain no visible text that matches a Forbidden_Term in Weather_App or Log_App.
2. THE Cycle_App SHALL use a Neutral_Name for the IndexedDB database name and for every localStorage and sessionStorage key.
3. THE Build_Output SHALL contain no text that matches a Forbidden_Term, including `index.html`, JavaScript, CSS, and source maps.
4. THE Cycle_App SHALL set the document title to the Decoy_Title in `index.html`.
5. WHILE Weather_App, Log_App, the Setup_Screen, or the erase prompt is displayed, THE Cycle_App SHALL keep the document title equal to the Decoy_Title.
6. THE Cycle_App SHALL use Neutral_Names for the app icon, manifest values, and any label that is visible outside the page.

### Requirement 10: No network

**User Story:** As a user, I want the app to send nothing off my device, so that my data cannot leak over the network.

#### Acceptance Criteria

1. THE Cycle_App SHALL make no use of `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, or `navigator.sendBeacon` in its source.
2. THE Cycle_App SHALL load all scripts, styles, fonts, and images from its own origin.
3. THE Build_Output `index.html` SHALL contain a `<meta http-equiv="Content-Security-Policy">` tag whose policy includes `connect-src 'none'`.
4. THE Cycle_App SHALL inject the Content-Security-Policy tag only in production builds, matching the witness Vite configuration.
5. THE Cycle_App SHALL set Vite `base` to `./` and SHALL set `build.modulePreload.polyfill` to `false`.
6. THE Cycle_App SHALL add no analytics or telemetry package and no new dependency beyond those already used by `apps/witness`.

### Requirement 11: Accessibility

**User Story:** As a user with accessibility needs, I want the app to be fully usable by keyboard and screen reader, so that the decoy and the log are accessible and draw no attention.

#### Acceptance Criteria

1. THE Cycle_App SHALL make every control reachable by keyboard with a visible focus ring.
2. THE Cycle_App SHALL associate every input with a label.
3. THE Cycle_App SHALL render text with a contrast ratio of at least 4.5:1 against its background.
4. THE Cycle_App SHALL render every touch target at least 44 by 44 CSS pixels.
5. THE Cycle_App SHALL convey every state, including Day_Marker presence, errors, and disabled dates, with text or a text alternative in addition to any color.
6. WHERE the user agent reports `prefers-reduced-motion: reduce`, THE Cycle_App SHALL disable transitions and animations.

### Requirement 12: Shared code and layout

**User Story:** As a maintainer, I want the app built on the shared code and the existing project layout, so that security-sensitive logic stays in one place.

#### Acceptance Criteria

1. THE Cycle_App SHALL access the Vault only through crypt-core and SHALL import no IndexedDB or WebCrypto API directly.
2. THE Cycle_App SHALL follow the directory layout, TypeScript strict configuration, Vite configuration, Vitest setup, and Playwright setup of `apps/witness`.
3. THE Cycle_App SHALL keep each source file small enough to review in one sitting, and SHALL split a file that mixes unrelated responsibilities.

### Requirement 13: Property tests

**User Story:** As a maintainer, I want automated tests for the data and calendar rules, so that regressions in the stored records are caught.

#### Acceptance Criteria

1. THE Cycle_App test suite SHALL include a fast-check property test showing that after any sequence of saves, the Vault contains exactly one Day_Record per distinct Date_Key and that record holds the most recent saved values for that date.
2. THE Cycle_App test suite SHALL include a fast-check property test showing that, for any year and month, Month_Grid contains exactly the number of days in that month, each under the correct weekday.
3. THE Cycle_App test suite SHALL include a fast-check property test showing that any valid Day_Record round-trips through save and load with an equal Flow_Level, an equal Mood_Rating, and an equal Symptom_Set compared as a set, including the empty Symptom_Set.
4. THE Cycle_App test suite SHALL include a fast-check property test showing that any Flow_Level from the set `none`, `light`, `medium`, `heavy` round-trips through its stored form.
5. THE Cycle_App test suite SHALL include a fast-check property test showing that, after any sequence of saves for any Date_Keys, no Record_Id in the stored records contains a Date_String.

### Requirement 14: End-to-end and accessibility tests

**User Story:** As a maintainer, I want end-to-end and accessibility tests, so that the privacy and accessibility promises are verified in a real browser.

#### Acceptance Criteria

1. THE Cycle_App Playwright suite SHALL assert that a full session, including setup, logging, Quick_Exit, and erase, produces zero network requests after the page load.
2. THE Cycle_App Playwright suite SHALL assert that a cold open shows only Weather_App and no Log_App element.
3. THE Cycle_App Playwright suite SHALL assert that the document title equals the Decoy_Title on cold open, on the Search_Field view, in Log_App, and after Quick_Exit.
4. THE Cycle_App Playwright suite SHALL assert that wrong-Passphrase submission shows the No_Results_Message.
5. THE Cycle_App test suite SHALL run axe-core against Weather_App, the day log, and Month_Grid and SHALL assert zero violations on each.
6. THE Cycle_App test suite SHALL scan Build_Output and the visible text for Forbidden_Terms and SHALL assert zero matches.
