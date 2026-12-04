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

const css = `
.cc-overlay{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6);z-index:2147483647}
.cc-form{background:#fff;color:#111;padding:20px;border-radius:8px;display:flex;flex-direction:column;gap:12px;min-width:260px;font:16px system-ui,sans-serif}
.cc-form input,.cc-form button{min-height:44px;min-width:44px;font:inherit;padding:8px 12px;border-radius:6px}
.cc-form input{border:2px solid #444;color:#111;background:#fff}
.cc-form button{border:2px solid #1a1a1a;cursor:pointer}
.cc-unlock{background:#1a1a1a;color:#fff}
.cc-cancel{background:#fff;color:#111}
.cc-form input:focus-visible,.cc-form button:focus-visible{outline:3px solid #005fcc;outline-offset:2px}
.cc-hint{position:fixed;bottom:12px;left:12px;background:#fff;color:#111;border:2px solid #111;padding:8px 12px;border-radius:6px;font:16px system-ui,sans-serif}
@media (prefers-reduced-motion:reduce){.cc-overlay,.cc-form,.cc-form *{transition:none!important;animation:none!important}}
`;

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
      <style>{css}</style>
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
