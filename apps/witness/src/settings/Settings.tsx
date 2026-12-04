import type { VaultHandle } from '@crypt/core';
import { ExorcisePanel } from './ExorcisePanel';
import { ExportPanel } from './ExportPanel';

export interface SettingsProps {
  vault: VaultHandle;
  /** Called with a fresh handle after the vault has been erased. */
  onErased: (newVault: VaultHandle) => void;
}

/** Settings screen: Export and Erase everything. */
export function Settings({ vault, onErased }: SettingsProps) {
  return (
    <section aria-labelledby="settings-heading" className="settings">
      <h1 id="settings-heading">Settings</h1>
      <ExportPanel vault={vault} />
      <ExorcisePanel vault={vault} onErased={onErased} />
    </section>
  );
}
