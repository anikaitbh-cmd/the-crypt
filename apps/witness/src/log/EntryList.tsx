import { useEffect, useState } from 'react';
import type { VaultHandle } from '@crypt/core';
import { loadEntriesOrdered } from './entryStore';
import { formatTimestamp } from './formatTimestamp';
import type { Entry } from './entryTypes';

export interface EntryListProps {
  vault: VaultHandle;
  /** Change this value to reload the list. */
  refreshKey?: number;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; entries: Entry[] };

export function EntryList({ vault, refreshKey }: EntryListProps) {
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    loadEntriesOrdered(vault).then(
      (ascending) => {
        if (!cancelled) setState({ status: 'ready', entries: ascending.slice().reverse() });
      },
      () => {
        if (!cancelled) setState({ status: 'failed' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [vault, refreshKey]);

  if (state.status === 'loading') {
    return <p role="status">Loading entries…</p>;
  }
  if (state.status === 'failed') {
    return <p role="alert">Entries could not be loaded.</p>;
  }
  if (state.entries.length === 0) {
    return <p>No entries yet.</p>;
  }

  return (
    <ul className="entry-list" aria-label="Entries, newest first">
      {state.entries.map((entry) => (
        <li key={entry.id} className="entry-list-item entry-card">
          <time className="entry-card-time" dateTime={entry.timestamp}>
            {formatTimestamp(entry.timestamp)}
          </time>
          <p className="entry-list-description">{entry.description}</p>
          {entry.location !== '' && (
            <p className="entry-list-location">Location: {entry.location}</p>
          )}
        </li>
      ))}
    </ul>
  );
}
