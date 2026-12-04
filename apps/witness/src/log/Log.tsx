import { useState } from 'react';
import type { VaultHandle } from '@crypt/core';
import { IntegrityView } from '../integrity/IntegrityView';
import { Settings } from '../settings/Settings';
import { EntryForm } from './EntryForm';
import { EntryList } from './EntryList';

export interface LogProps {
  vault: VaultHandle;
  demo: boolean;
  /** Called with a fresh handle after everything has been erased. */
  onErased: (newVault: VaultHandle) => void;
}

type Section = 'entries' | 'integrity' | 'settings';

const SECTIONS: ReadonlyArray<{ id: Section; label: string }> = [
  { id: 'entries', label: 'Entries' },
  { id: 'integrity', label: 'Integrity' },
  { id: 'settings', label: 'Settings' },
];

/** Root of the unlocked app. All state lives here so it unmounts on Quick Exit. */
export function Log({ vault, demo, onErased }: LogProps) {
  const [section, setSection] = useState<Section>('entries');
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <div className="log">
      <nav aria-label="Sections" className="log-nav">
        <div className="log-tabs">
          {SECTIONS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className="log-nav-button"
              aria-current={section === id ? 'page' : undefined}
              onClick={() => setSection(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>
      <main className="log-main">
        {section === 'entries' && (
          <>
            <EntryForm vault={vault} onSaved={() => setRefreshKey((key) => key + 1)} />
            <EntryList vault={vault} refreshKey={refreshKey} />
          </>
        )}
        {section === 'integrity' && <IntegrityView vault={vault} demo={demo} />}
        {section === 'settings' && <Settings vault={vault} onErased={onErased} />}
      </main>
    </div>
  );
}
