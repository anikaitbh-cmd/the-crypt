import { useState } from 'react';
import type { FormEvent } from 'react';
import type { VaultHandle } from '@crypt/core';
import { SETUP_COMPLETE_KEY } from '../vaultName';
import { canCreateVault, MIN_PASSPHRASE_LENGTH } from './passphraseRules';

export interface SetupScreenProps {
  vault: VaultHandle;
  /** Called after the vault is created, locked, and the setup flag is stored. */
  onDone: () => void;
}

function describeProblem(passphrase: string, confirmation: string, acknowledged: boolean): string {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    return `Error: the passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`;
  }
  if (confirmation !== passphrase) {
    return 'Error: the two entries differ.';
  }
  if (!acknowledged) {
    return 'Error: confirm that you have read the explanation.';
  }
  return '';
}

export function SetupScreen({ vault, onDone }: SetupScreenProps) {
  const [passphrase, setPassphrase] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!canCreateVault({ passphrase, confirmation, acknowledged })) {
      setMessage(describeProblem(passphrase, confirmation, acknowledged));
      return;
    }
    setMessage('');
    setBusy(true);
    try {
      await vault.unlock(passphrase); // creates the vault on first use
      vault.lock(); // setup must not leave the vault open
      localStorage.setItem(SETUP_COMPLETE_KEY, '1');
      onDone();
    } catch {
      setMessage('Error: setup could not be completed. Try again.');
      setBusy(false);
    }
  }

  return (
    <main>
      <h1>Set up</h1>
      <p>
        To open the log, press and hold the temperature, then type your passphrase in
        the search field. This explanation is shown only once.
      </p>
      <p>
        There is no recovery. If you lose the passphrase, the data cannot be read.
      </p>
      <form onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor="setup-passphrase">
            Passphrase ({MIN_PASSPHRASE_LENGTH} or more characters)
          </label>
          <input
            id="setup-passphrase"
            type="password"
            autoComplete="new-password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="setup-confirmation">Confirm passphrase</label>
          <input
            id="setup-confirmation"
            type="password"
            autoComplete="new-password"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
          />
        </div>
        <div>
          <input
            id="setup-acknowledge"
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
          />
          <label htmlFor="setup-acknowledge">
            I understand how to open the log and that the passphrase cannot be recovered.
          </label>
        </div>
        <p role="alert">{message}</p>
        <button type="submit" disabled={busy}>
          Continue
        </button>
      </form>
    </main>
  );
}
