import { useCallback, useEffect, useState } from 'react';
import { verifyChain } from '@crypt/core';
import type { ChainEntry, VaultHandle } from '@crypt/core';
import { findSequenceIrregularity, loadEntriesOrdered } from '../log/entryStore';
import type { Entry } from '../log/entryTypes';
import { simulateTampering } from './simulateTamper';

/** Decorative status icon. The text beside it carries the meaning. */
function StatusIcon({ kind }: { kind: 'ok' | 'warning' }) {
  return (
    <svg className="integrity-icon" viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" focusable="false">
      {kind === 'ok' ? (
        <>
          <circle cx="12" cy="12" r="11" fill="currentColor" />
          <path d="M6.5 12.5l3.5 3.5 7.5-8" className="integrity-icon-mark" />
        </>
      ) : (
        <>
          <path d="M12 2L23 21H1z" fill="currentColor" strokeLinejoin="round" />
          <path d="M12 9v6M12 17.5v1" className="integrity-icon-mark" />
        </>
      )}
    </svg>
  );
}

export interface IntegrityViewProps {
  vault: VaultHandle;
  /** Demo mode: shows the simulate-tampering control. No edit path exists otherwise. */
  demo?: boolean;
}

type CheckState =
  | { status: 'checking' }
  | { status: 'failed' }
  | { status: 'intact' }
  | { status: 'broken'; entry: Entry };

function toChainEntry(entry: Entry): ChainEntry {
  return {
    seq: entry.seq,
    timestamp: entry.timestamp,
    description: entry.description,
    location: entry.location,
    hash: entry.hash,
  };
}

async function checkChain(vault: VaultHandle): Promise<{ result: CheckState; count: number }> {
  const entries = await loadEntriesOrdered(vault);
  return { result: await evaluate(entries), count: entries.length };
}

async function evaluate(entries: Entry[]): Promise<CheckState> {
  const irregular = findSequenceIrregularity(entries);
  const brokenIndex = irregular ?? (await verifyChain(entries.map(toChainEntry)));
  if (brokenIndex === null) return { status: 'intact' };
  const entry = entries[brokenIndex];
  return entry === undefined ? { status: 'failed' } : { status: 'broken', entry };
}

export function IntegrityView({ vault, demo = false }: IntegrityViewProps) {
  const [state, setState] = useState<CheckState>({ status: 'checking' });
  const [runId, setRunId] = useState(0);
  const [count, setCount] = useState(0);
  const [tamperFailed, setTamperFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'checking' });
    checkChain(vault).then(
      ({ result, count: total }) => {
        if (cancelled) return;
        setCount(total);
        setState(result);
      },
      () => {
        if (!cancelled) setState({ status: 'failed' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [vault, runId]);

  const retry = useCallback(() => setRunId((n) => n + 1), []);

  const tamper = useCallback(async () => {
    setTamperFailed(false);
    try {
      await simulateTampering(vault);
    } catch {
      setTamperFailed(true);
    }
    setRunId((n) => n + 1);
  }, [vault]);

  return (
    <section className="integrity-view" aria-labelledby="integrity-heading">
      <h2 id="integrity-heading">Integrity</h2>
      <div className="integrity-result" aria-live="polite">
        {state.status === 'checking' && <p>Checking chain…</p>}
        {state.status === 'intact' && (
          <div className="integrity-panel integrity-panel-ok">
            <StatusIcon kind="ok" />
            <div>
              <p className="integrity-intact">Chain intact</p>
              <p className="integrity-count">
                {count} {count === 1 ? 'entry' : 'entries'} checked
              </p>
            </div>
          </div>
        )}
        {state.status === 'broken' && (
          <div className="integrity-broken">
            <div className="integrity-panel integrity-panel-warning">
              <StatusIcon kind="warning" />
              <p className="integrity-title">Chain broken. This is the first broken link:</p>
            </div>
            <dl className="entry-card entry-card-broken">
              <dt>Sequence number</dt>
              <dd>{state.entry.seq}</dd>
              <dt>Timestamp</dt>
              <dd>{state.entry.timestamp}</dd>
              <dt>Description</dt>
              <dd className="integrity-description">{state.entry.description}</dd>
            </dl>
          </div>
        )}
        {state.status === 'failed' && (
          <div>
            <p>The check could not be completed.</p>
            <button type="button" onClick={retry}>
              Retry
            </button>
          </div>
        )}
      </div>
      <p className="integrity-note">
        The chain alone cannot detect deletion of the newest entry. To check for that,
        compare against an earlier export.
      </p>
      {demo && (
        <div className="integrity-demo">
          <button
            type="button"
            onClick={() => void tamper()}
            disabled={count < 2}
            aria-describedby={count < 2 ? 'integrity-demo-hint' : undefined}
          >
            Simulate tampering
          </button>
          {count < 2 && <p id="integrity-demo-hint">At least 2 entries are needed</p>}
          {tamperFailed && <p role="alert">Tampering could not be simulated.</p>}
        </div>
      )}
    </section>
  );
}
