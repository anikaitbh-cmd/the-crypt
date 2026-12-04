import { useState } from 'react';
import type { FormEvent } from 'react';
import type { VaultHandle } from '@crypt/core';
import { validatePasscode } from './passcodeRules';
import type { PasscodeIssue } from './passcodeRules';

export const SETUP_COMPLETE_KEY = 'calc-prefs';

export interface SetupScreenProps {
  vault: VaultHandle;
  /** Called after the vault is created and the setup flag is stored. */
  onComplete: () => void;
}

const ISSUE_MESSAGES: Record<Exclude<PasscodeIssue, null>, string> = {
  'too-short': 'Error: the passcode must be at least 6 digits.',
  'non-digit': 'Error: the passcode may only contain the digits 0 to 9.',
  mismatch: 'Error: the two entries differ.',
};

export function SetupScreen({ vault, onComplete }: SetupScreenProps) {
  const [passcode, setPasscode] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const issue = validatePasscode(passcode, confirmation);
    if (issue !== null) {
      setMessage(ISSUE_MESSAGES[issue]);
      return;
    }
    setMessage('');
    setBusy(true);
    try {
      await vault.unlock(passcode);
      // Creating the vault leaves it unlocked; the Calculator must unlock it itself.
      vault.lock();
      localStorage.setItem(SETUP_COMPLETE_KEY, '1');
      onComplete();
    } catch {
      setMessage('Error: setup could not be completed. Try again.');
      setBusy(false);
    }
  }

  return (
    <main>
      <h1>Set up</h1>
      <p>
        To open the log, type your passcode and then press = on the calculator. This
        explanation is shown only once.
      </p>
      <p>There is no recovery. If you lose the passcode, the data cannot be read.</p>
      <p>Export the vault from the log to keep a backup.</p>
      <form onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor="setup-passcode">Passcode (6 or more digits)</label>
          <input
            id="setup-passcode"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="setup-confirmation">Confirm passcode</label>
          <input
            id="setup-confirmation"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
          />
        </div>
        <p role="alert">{message}</p>
        <button type="submit" disabled={busy}>
          Continue
        </button>
      </form>
    </main>
  );
}
