/**
 * Disguise — decoy-first shell.
 *
 * Modes: `decoy` (default), `prompt` (passphrase entry over the decoy),
 * `unlocked` (real app mounted). The real app is mounted only in `unlocked`.
 * The document title is pinned to `decoyTitle` in every mode. No history
 * entries are ever created. Wording is neutral and reveals nothing.
 *
 * Requirements: 6.1, 6.2, 6.3, 6.5
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { VaultHandle } from '../vault.js';
import { QuickExit } from './QuickExit.js';
import { SessionProvider } from './SessionProvider.js';
import { useGesture } from './gesture.js';
// A real stylesheet, not an inline <style>: apps forbid inline styles (style-src 'self').
import './disguise.css';
import type { GestureConfig } from './gesture.js';

export type { GestureConfig };

type Mode = 'decoy' | 'prompt' | 'unlocked';

export interface DisguiseProps {
  decoy: ReactNode;
  decoyTitle: string;
  gesture: GestureConfig;
  realApp: ReactNode;
  vault: VaultHandle;
  /** Optional. Called once on mount with `requestUnlockedMode`, which moves
   *  straight to `unlocked` (for decoys that already unlocked the vault
   *  themselves). */
  onExternalUnlock?: (requestUnlockedMode: () => void) => void;
}


function DisguiseInner(props: DisguiseProps) {
  const { decoy, decoyTitle, gesture, realApp, vault, onExternalUnlock } = props;
  const [mode, setMode] = useState<Mode>('decoy');
  const [passphrase, setPassphrase] = useState('');
  const [hint, setHint] = useState(false);
  const busy = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const externalUnlockRef = useRef(onExternalUnlock);
  const externalUnlockCalled = useRef(false);

  // Same effect as a successful prompt submit: clear entry state, go unlocked.
  const requestUnlockedMode = useCallback(() => {
    setPassphrase('');
    setHint(false);
    setMode('unlocked');
  }, []);

  // Call onExternalUnlock exactly once on mount, if provided.
  useEffect(() => {
    if (externalUnlockCalled.current) return;
    externalUnlockCalled.current = true;
    externalUnlockRef.current?.(requestUnlockedMode);
  }, [requestUnlockedMode]);

  // Pin the title on mount, every transition, and unmount.
  useEffect(() => {
    document.title = decoyTitle;
    return () => {
      document.title = decoyTitle;
    };
  }, [decoyTitle, mode]);

  useEffect(() => {
    if (mode === 'prompt') inputRef.current?.focus();
  }, [mode]);

  const openPrompt = useCallback(() => {
    setHint(false);
    setMode('prompt');
  }, []);

  const handlers = useGesture(gesture, mode === 'decoy', openPrompt);

  const cancel = useCallback(() => {
    setPassphrase('');
    setMode('decoy');
  }, []);

  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (busy.current) return;
      busy.current = true;
      const entered = passphrase;
      setPassphrase('');
      try {
        await vault.unlock(entered);
        setMode('unlocked');
      } catch {
        // Any error: generic hint only, no detail about which step failed.
        setHint(true);
        setMode('decoy');
      } finally {
        busy.current = false;
      }
    },
    [passphrase, vault],
  );

  const exit = useCallback(() => {
    setPassphrase('');
    setMode('decoy');
  }, []);

  if (mode === 'unlocked') {
    return (
      <>
        <QuickExit vault={vault} onExit={exit} />
        {realApp}
      </>
    );
  }

  return (
    <>
      <div {...handlers}>{decoy}</div>
      {hint && mode === 'decoy' ? (
        <div className="cc-hint" role="status">
          Couldn&apos;t open
        </div>
      ) : null}
      {mode === 'prompt' ? (
        <div className="cc-overlay" role="dialog" aria-modal="true" aria-label="Enter code">
          <form className="cc-form" onSubmit={submit}>
            <label htmlFor="cc-passphrase">Code</label>
            <input
              id="cc-passphrase"
              ref={inputRef}
              type="password"
              autoComplete="off"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
            />
            <button type="submit" className="cc-unlock">
              Unlock
            </button>
            <button type="button" className="cc-cancel" onClick={cancel}>
              Cancel
            </button>
          </form>
        </div>
      ) : null}
    </>
  );
}

/** Renders the decoy until the secret gesture and a correct passphrase reveal the real app. */
export function Disguise(props: DisguiseProps) {
  return (
    <SessionProvider vault={props.vault}>
      <DisguiseInner {...props} />
    </SessionProvider>
  );
}
