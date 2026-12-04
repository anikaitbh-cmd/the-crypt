import { useState } from 'react';
import type { FormEvent } from 'react';
import { VaultExorcisedError } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { SETUP_COMPLETE_KEY } from '../vaultName';
import './eraseControl.css';

export interface EraseControlProps {
  vault: VaultHandle;
  /** Called once the vault has been erased (or was already erased). */
  onErased: () => void;
}

/**
 * Passphrase-gated "Erase everything". This is the only delete path in the
 * app; there is deliberately no control that deletes a single record.
 */
export function EraseControl({ vault, onErased }: EraseControlProps) {
  const [asking, setAsking] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  function collapse() {
    setAsking(false);
    setPassphrase('');
    setMessage('');
  }

  function finish() {
    setPassphrase('');
    localStorage.removeItem(SETUP_COMPLETE_KEY);
    onErased();
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const correct = await vault.verifyPassphrase(passphrase);
      if (!correct) {
        setMessage('Error: That passphrase is wrong. Nothing was erased.');
        setBusy(false);
        return;
      }
      await vault.exorcise();
      finish();
    } catch (error) {
      if (error instanceof VaultExorcisedError) {
        // Already erased elsewhere: same end state as a successful erase.
        finish();
        return;
      }
      setMessage('Error: Erasing could not be completed. Try again.');
      setBusy(false);
    }
  }

  if (!asking) {
    return (
      <section aria-labelledby="erase-heading" className="erase-control">
        <h2 id="erase-heading">Erase</h2>
        <button type="button" onClick={() => setAsking(true)}>
          Erase everything
        </button>
      </section>
    );
  }

  return (
    <section aria-labelledby="erase-heading" className="erase-control">
      <h2 id="erase-heading">Erase</h2>
      <form onSubmit={handleSubmit} noValidate>
        <p>This permanently deletes all entries. Enter your passphrase to confirm.</p>
        <div className="erase-control-field">
          <label htmlFor="erase-passphrase">Passphrase</label>
          <input
            id="erase-passphrase"
            type="password"
            autoComplete="off"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
          />
        </div>
        <div role="alert" className="erase-control-message">
          {message !== '' && <p>{message}</p>}
        </div>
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
