import { useCallback, useEffect, useRef, useState } from 'react';
import { Disguise, VaultExorcisedError, hasVault, openVault } from '@crypt/core';
import type { GestureConfig, VaultHandle } from '@crypt/core';
import { Log } from './log/Log';
import { SetupScreen } from './setup/SetupScreen';
import { SETUP_COMPLETE_KEY, VAULT_DB_NAME } from './vaultName';
import { Weather } from './weather/Weather';

const DECOY_TITLE = 'Weather';

/**
 * Disguise requires a gesture config. The real unlock path is the Weather search
 * field, so this is a spare path: six function keys (F13 to F18) that most
 * keyboards cannot produce, so it cannot fire by accident and names nothing.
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
  // One handle in one state slot so erase can swap it.
  const [vault, setVault] = useState<VaultHandle>(() => openVault(VAULT_DB_NAME));
  // null while the boot hasVault check is pending.
  const [vaultExists, setVaultExists] = useState<boolean | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [bootId, setBootId] = useState(0);
  // Bumped whenever the handle is replaced so Disguise remounts on the new vault.
  const [vaultGeneration, setVaultGeneration] = useState(0);
  const requestUnlockedMode = useRef<(() => void) | null>(null);

  // Boot: hasVault is authoritative over the localStorage flag.
  useEffect(() => {
    let cancelled = false;
    hasVault(VAULT_DB_NAME).then(
      (exists) => {
        if (!cancelled) setVaultExists(exists);
      },
      () => {
        // Treat an unreadable database as "no vault yet".
        if (!cancelled) setVaultExists(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [bootId]);

  // Replace the handle with a fresh one and run the boot sequence again.
  const resetToBoot = useCallback(() => {
    clearSetupFlag();
    setVault(openVault(VAULT_DB_NAME));
    setVaultGeneration((n) => n + 1);
    setVaultExists(null);
    setShowSetup(false);
    setBootId((n) => n + 1);
  }, []);

  // A VaultExorcisedError that nothing else caught resets to the boot sequence.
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

  const handleOpenSetup = useCallback(() => setShowSetup(true), []);

  const handleSetupDone = useCallback(() => {
    setShowSetup(false);
    setVaultExists(true);
  }, []);

  const decoy =
    showSetup && vaultExists === false ? (
      <SetupScreen vault={vault} onDone={handleSetupDone} />
    ) : (
      <Weather vault={vault} onUnlocked={handleUnlocked} onOpenSetup={handleOpenSetup} />
    );

  return (
    <Disguise
      key={vaultGeneration}
      decoy={decoy}
      decoyTitle={DECOY_TITLE}
      gesture={SPARE_GESTURE}
      realApp={<Log vault={vault} onErased={resetToBoot} />}
      vault={vault}
      onExternalUnlock={onExternalUnlock}
    />
  );
}
