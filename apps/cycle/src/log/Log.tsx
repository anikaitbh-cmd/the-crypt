import { useCallback, useEffect, useState } from 'react';
import type { VaultHandle } from '@crypt/core';
import { DayForm } from './DayForm';
import { EraseControl } from './EraseControl';
import { MonthGrid } from './MonthGrid';
import { loadAllDayRecords } from './dayRecordStore';
import { toDateKey } from './dayRecordTypes';
import type { DateKey, StoredDayRecord } from './dayRecordTypes';

export interface LogProps {
  vault: VaultHandle;
  /** Called once everything has been erased. */
  onErased: () => void;
  /** Injected so tests can fix the current local date. Defaults to now. */
  today?: Date;
}

/** Root of the unlocked app. All state lives here so it unmounts on Quick Exit. */
export function Log({ vault, onErased, today }: LogProps) {
  // Fixed at first render so the grid opens on the current month and stays put.
  const [now] = useState<Date>(() => today ?? new Date());
  const [records, setRecords] = useState<readonly StoredDayRecord[]>([]);
  const [selected, setSelected] = useState<DateKey>(() => toDateKey(now));
  const [loadError, setLoadError] = useState('');

  const refresh = useCallback(async () => {
    try {
      setRecords(await loadAllDayRecords(vault));
      setLoadError('');
    } catch {
      setLoadError('Error: Saved entries could not be loaded');
    }
  }, [vault]);

  useEffect(() => {
    let cancelled = false;
    loadAllDayRecords(vault)
      .then((loaded) => {
        if (cancelled) return;
        setRecords(loaded);
        setLoadError('');
      })
      .catch(() => {
        if (!cancelled) setLoadError('Error: Saved entries could not be loaded');
      });
    return () => {
      cancelled = true;
    };
  }, [vault]);

  return (
    <main className="log-main">
      <h1>Daily log</h1>
      <div role="alert" className="log-errors">
        {loadError !== '' && <p>{loadError}</p>}
      </div>
      <MonthGrid records={records} today={now} selected={selected} onSelectDate={setSelected} />
      <DayForm
        vault={vault}
        dateKey={selected}
        today={now}
        onDateChange={setSelected}
        onSaved={() => {
          void refresh();
        }}
      />
      <EraseControl vault={vault} onErased={onErased} />
    </main>
  );
}
