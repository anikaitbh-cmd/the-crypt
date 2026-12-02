/**
 * SessionProvider — React context carrying the VaultHandle.
 *
 * VaultHandle has a synchronous `state` getter but no event emitter, so the
 * provider keeps a copy of the state in React state and exposes `refresh()`
 * which re-reads `vault.state`. Disguise and QuickExit call `refresh()` after
 * unlock, lock, or exorcise.
 *
 * Requirements: 6.1, 6.4
 */

import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { VaultHandle, VaultState } from '../vault.js';

interface SessionContextValue {
  vault: VaultHandle;
  state: VaultState;
  refresh: () => void;
}

const SessionReactContext = createContext<SessionContextValue | null>(null);

function useSessionContext(hookName: string): SessionContextValue {
  const value = useContext(SessionReactContext);
  if (value === null) {
    throw new Error(`${hookName} must be used inside a SessionProvider`);
  }
  return value;
}

/** Provides the vault and its observable state to descendants. */
export function SessionProvider(props: { vault: VaultHandle; children: ReactNode }) {
  const { vault, children } = props;
  const [state, setState] = useState<VaultState>(vault.state);

  const refresh = useCallback(() => {
    setState(vault.state);
  }, [vault]);

  const value = useMemo<SessionContextValue>(
    () => ({ vault, state, refresh }),
    [vault, state, refresh],
  );

  return <SessionReactContext.Provider value={value}>{children}</SessionReactContext.Provider>;
}

/** Returns the VaultHandle. Throws a plain Error outside a SessionProvider. */
export function useVault(): VaultHandle {
  return useSessionContext('useVault').vault;
}

/** Returns the current VaultState; re-renders after `refresh()` detects a change. */
export function useVaultState(): VaultState {
  return useSessionContext('useVaultState').state;
}

/** Returns a function that re-reads `vault.state` and re-renders on change. */
export function useRefreshVaultState(): () => void {
  return useSessionContext('useRefreshVaultState').refresh;
}
