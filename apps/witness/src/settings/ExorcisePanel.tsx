import { useState } from 'react';
import type { FormEvent } from 'react';
import { VaultExorcisedError, openVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { SETUP_COMPLETE_KEY } from '../setup/SetupScreen';
import { VAULT_DB_NAME } from '../vaultName';

export interface ExorcisePanelProps {
  vault: VaultHandle;
  /** Called with a fresh handle after the vault has been erased. */
  onErased: (newVault: VaultHandle) => void;
}

export function ExorcisePanel({ vault, onErased }: ExorcisePanelProps) {
  const [asking, setAsking] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  function collapse() {
    setAsking(false);
    setPasscode('');
    setMessage('');
  }

  function finish() {
    localStorage.removeItem(SETUP_COMPLETE_KEY);
    onErased(openVault(VAULT_DB_NAME));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const correct = await vault.verifyPassphrase(passcode);
      if (!correct) {
        setMessage('Passcode is wrong');
        setBusy(false);
        return;
      }
      await vault.exorcise();
      setPasscode('');
      finish();
    } catch (error) {
      if (error instanceof VaultExorcisedError) {
        setPasscode('');
        finish();
        return;
      }
      setMessage('Error: erasing could not be completed. Try again.');
      setBusy(false);
    }
  }

  if (!asking) {
    return (
      <section aria-labelledby="erase-heading" className="exorcise-panel">
        <h2 id="erase-heading">Erase</h2>
        <button type="button" onClick={() => setAsking(true)}>
          Erase everything
        </button>
      </section>
    );
  }

  return (
    <section aria-labelledby="erase-heading" className="exorcise-panel">
      <h2 id="erase-heading">Erase</h2>
      <form onSubmit={handleSubmit} noValidate>
        <p>This permanently deletes all entries. Type your passcode to confirm.</p>
        <div className="exorcise-field">
          <label htmlFor="erase-passcode">Passcode</label>
          <input
            id="erase-passcode"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
          />
        </div>
        <p role="alert" className="exorcise-message">
          {message}
        </p>
        <button type="submit" disabled={busy}>
          Erase everything
        </button>{' '}
        <button type="button" onClick={collapse} disabled={busy}>
          Cancel
        </button>
      </form>
    </section>
  );
}
