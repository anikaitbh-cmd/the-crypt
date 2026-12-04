import { useState } from 'react';
import type { FormEvent } from 'react';
import { exportVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';

export interface ExportPanelProps {
  vault: VaultHandle;
}

/** Neutral file name: no app name, no description of the contents. */
function backupFileName(): string {
  return `backup-${new Date().toISOString().slice(0, 10)}.bin`;
}

/** Hands the bytes to the browser as a local file. Nothing leaves the device. */
function downloadBytes(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function ExportPanel({ vault }: ExportPanelProps) {
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus('');
    setFailed(false);
    let bytes: Uint8Array;
    try {
      bytes = await exportVault(vault, passphrase);
    } catch {
      setFailed(true);
      setStatus('Export failed');
      setBusy(false);
      return;
    }
    downloadBytes(bytes, backupFileName());
    setPassphrase('');
    setStatus('Export complete');
    setBusy(false);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="export-panel">
      <h2>Export</h2>
      <div className="export-panel-field">
        <label htmlFor="export-passphrase">Export passphrase</label>
        <input
          id="export-passphrase"
          type="password"
          autoComplete="off"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
        />
      </div>
      <button type="submit" disabled={busy}>
        Export
      </button>
      {failed ? (
        <p role="alert" className="export-panel-status">
          {status}
        </p>
      ) : (
        <p role="status" className="export-panel-status">
          {status}
        </p>
      )}
    </form>
  );
}
