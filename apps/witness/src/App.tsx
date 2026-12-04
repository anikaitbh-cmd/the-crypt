import { useCallback, useEffect, useRef, useState } from 'react';
import { Disguise, VaultExorcisedError, hasVault, openVault } from '@crypt/core';
import type { GestureConfig, VaultHandle } from '@crypt/core';
import { Calculator } from './calculator/Calculator';
import { isDemoMode } from './integrity/demoMode';
import { Log } from './log/Log';
import { SETUP_COMPLETE_KEY, SetupScreen } from './setup/SetupScreen';
import { VAULT_DB_NAME } from './vaultName';

const DECOY_TITLE = 'Calculator';

/**
 * Disguise's own gesture opens a generic passphrase prompt. Witness unlocks from
 * the calculator's `=` key instead, so this gesture is a spare path. It is six
 * function keys (F13 to F18) that most keyboards cannot produce and the calculator
 * never uses, so it cannot fire by accident, does not conflict with calculator
 * input, and does not mention the app.
 */
const SPARE_GESTURE: GestureConfig = {
  type: 'key-sequence',
  keys: ['F13', 'F14', 'F15', 'F16', 'F17', 'F18'],
};

function clearSetupFlag(): void {
  try {
    window.localStorage.removeItem(SETUP_COMPLETE_KEY);
  } catch {
    // Storage may be unavailable; hasVault is authoritative anyway.
  }
}

export function App() {
  // One handle in one state slot so exorcise can swap it.
  const [vault, setVault] = useState<VaultHandle>(() => openVault(VAULT_DB_NAME));
  // null while the boot hasVault check is pending.
  const [setupComplete, setSetupComplete] = useState<boolean | null>(null);
  const [bootId, setBootId] = useState(0);
  // Bumped whenever the handle is replaced so Disguise remounts on the new vault.
  const [vaultGeneration, setVaultGeneration] = useState(0);
  const [demo] = useState(() => isDemoMode(window.location.search));
  const requestUnlockedMode = useRef<(() => void) | null>(null);
  const vaultRef = useRef(vault);
  vaultRef.current = vault;

  // Boot: hasVault is authoritative over the localStorage flag.
  useEffect(() => {
    let cancelled = false;
    hasVault(VAULT_DB_NAME).then(
      (exists) => {
        if (!cancelled) setSetupComplete(exists);
      },
      () => {
        // Treat an unreadable database as "no vault yet".
        if (!cancelled) setSetupComplete(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [bootId]);

  // A VaultExorcisedError outside the exorcise flow resets to the boot sequence.
  const resetToBoot = useCallback(() => {
    clearSetupFlag();
    setVault(openVault(VAULT_DB_NAME));
    setVaultGeneration((n) => n + 1);
    setSetupComplete(null);
    setBootId((n) => n + 1);
  }, []);

  useEffect(() => {
    const onRejection = (event: PromiseRejectionEvent) => {
      if (event.reason instanceof VaultExorcisedError) {
        event.preventDefault();
        resetToBoot();
      }
    };
    window.addEventListener('unhandledrejection', onRejection);
    return () => window.removeEventListener('unhandledrejection', onRejection);
  }, [resetToBoot]);

  const onExternalUnlock = useCallback((request: () => void) => {
    requestUnlockedMode.current = request;
  }, []);

  const handleUnlocked = useCallback(() => {
    requestUnlockedMode.current?.();
  }, []);

  const handleErased = useCallback((newVault: VaultHandle) => {
    setVault(newVault);
    setVaultGeneration((n) => n + 1);
    setSetupComplete(false);
  }, []);

  const handleSetupComplete = useCallback(() => setSetupComplete(true), []);

  let decoy;
  if (setupComplete === null) {
    decoy = <Calculator vault={vault} onUnlocked={handleUnlocked} setupComplete={false} disabled />;
  } else if (setupComplete) {
    decoy = <Calculator vault={vault} onUnlocked={handleUnlocked} setupComplete />;
  } else {
    decoy = <SetupScreen vault={vault} onComplete={handleSetupComplete} />;
  }

  return (
    <Disguise
      key={vaultGeneration}
      decoy={decoy}
      decoyTitle={DECOY_TITLE}
      gesture={SPARE_GESTURE}
      realApp={<Log vault={vault} demo={demo} onErased={handleErased} />}
      vault={vault}
      onExternalUnlock={onExternalUnlock}
    />
  );
}
