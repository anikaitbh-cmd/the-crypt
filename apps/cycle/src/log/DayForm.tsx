import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { VaultHandle } from '@crypt/core';
import { loadDayRecord, saveDayRecord } from './dayRecordStore';
import { SYMPTOMS, isDateKey, toDateKey } from './dayRecordTypes';
import type { DateKey, FlowLevel, MoodRating, Symptom } from './dayRecordTypes';
import './dayForm.css';

export interface DayFormProps {
  vault: VaultHandle;
  /** Date the form opens on (YYYY-MM-DD). */
  dateKey: DateKey;
  /** Injected so tests can fix the current local date. Defaults to now. */
  today?: Date;
  /** Called after a record has been written. */
  onSaved?: (dateKey: DateKey) => void;
  /** Called when the person picks another date in the form. */
  onDateChange?: (dateKey: DateKey) => void;
}

/** Each level has its own icon shape and a text label, so it is never shown by color alone. */
const FLOW_OPTIONS: ReadonlyArray<{ value: FlowLevel; label: string; icon: string }> = [
  { value: 'none', label: 'None', icon: '○' },
  { value: 'light', label: 'Light', icon: '◔' },
  { value: 'medium', label: 'Medium', icon: '◑' },
  { value: 'heavy', label: 'Heavy', icon: '●' },
];

const MOOD_VALUES: readonly MoodRating[] = [1, 2, 3, 4, 5];

export function DayForm({ vault, dateKey, today, onSaved, onDateChange }: DayFormProps) {
  const [date, setDate] = useState<DateKey>(dateKey);
  const [flow, setFlow] = useState<FlowLevel>('none');
  const [mood, setMood] = useState<MoodRating | null>(null);
  const [symptoms, setSymptoms] = useState<readonly Symptom[]>([]);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDate(dateKey);
  }, [dateKey]);

  const todayKey = toDateKey(today ?? new Date());
  const dateValid = isDateKey(date);
  const isFuture = dateValid && date > todayKey;
  const unavailable = !dateValid || isFuture;

  // Prefill from the stored record for the chosen date, else the no-record default.
  useEffect(() => {
    let cancelled = false;
    setError('');
    setConfirmation('');
    setFlow('none');
    setMood(null);
    setSymptoms([]);
    if (!isDateKey(date)) return undefined;
    loadDayRecord(vault, date)
      .then((record) => {
        if (cancelled || record === undefined) return;
        setFlow(record.flowLevel);
        setMood(record.moodRating);
        setSymptoms(record.symptoms);
      })
      .catch(() => {
        if (!cancelled) setError('Error: The saved entry could not be loaded');
      });
    return () => {
      cancelled = true;
    };
  }, [vault, date]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setConfirmation('');
    if (unavailable) {
      setError('Error: This date is not available');
      return;
    }
    if (mood === null) {
      setError('Error: Choose a mood rating from 1 to 5');
      return;
    }
    setError('');
    setBusy(true);
    try {
      // Built in SYMPTOMS order from the checked set, so each value appears once.
      const checked = SYMPTOMS.filter((symptom) => symptoms.includes(symptom));
      await saveDayRecord(vault, {
        dateKey: date,
        flowLevel: flow,
        moodRating: mood,
        symptoms: checked,
      });
    } catch {
      setError('Error: The entry was not saved');
      setBusy(false);
      return;
    }
    setBusy(false);
    setConfirmation(`Saved entry for ${date}`);
    onSaved?.(date);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="day-form">
      <div>
        <label htmlFor="day-date">Date</label>
        <input
          id="day-date"
          type="date"
          value={date}
          max={todayKey}
          onChange={(e) => {
            setDate(e.target.value);
            onDateChange?.(e.target.value);
          }}
        />
      </div>
      {isFuture && (
        <p className="day-form-note">This date is in the future and is unavailable.</p>
      )}
      <div>
        <label htmlFor="day-flow">Flow</label>
        <select
          id="day-flow"
          value={flow}
          disabled={unavailable}
          onChange={(e) => setFlow(e.target.value as FlowLevel)}
        >
          {FLOW_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.icon} {option.label}
            </option>
          ))}
        </select>
      </div>
      <fieldset className="day-form-mood" disabled={unavailable}>
        <legend>Mood rating (1 to 5)</legend>
        <div className="day-form-mood-options">
          {MOOD_VALUES.map((value) => (
            <label key={value} className="day-form-mood-option">
              <input
                type="radio"
                name="day-mood"
                value={value}
                checked={mood === value}
                onChange={() => setMood(value)}
              />
              {value}
            </label>
          ))}
        </div>
        <div className="day-form-mood-scale" aria-hidden="true">
          <span>1 = low</span>
          <span>5 = high</span>
        </div>
      </fieldset>
      <fieldset className="day-form-symptom-fields" disabled={unavailable}>
        <legend>Symptoms (optional)</legend>
        <div className="day-form-symptoms">
          {SYMPTOMS.map((symptom) => (
            <label key={symptom} className="day-form-symptom-option">
              <input
                type="checkbox"
                name="day-symptoms"
                value={symptom}
                checked={symptoms.includes(symptom)}
                onChange={(e) =>
                  setSymptoms((current) =>
                    e.target.checked
                      ? current.includes(symptom)
                        ? current
                        : [...current, symptom]
                      : current.filter((value) => value !== symptom),
                  )
                }
              />
              {symptom.charAt(0).toUpperCase() + symptom.slice(1)}
            </label>
          ))}
        </div>
      </fieldset>
      <div role="alert" className="day-form-errors">
        {error !== '' && <p>{error}</p>}
      </div>
      <div role="status" className="day-form-confirmation">
        {confirmation !== '' && <p>{confirmation}</p>}
      </div>
      <button type="submit" disabled={busy || unavailable}>
        Save
      </button>
    </form>
  );
}
