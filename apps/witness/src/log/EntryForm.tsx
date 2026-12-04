import { useState } from 'react';
import type { FormEvent } from 'react';
import type { VaultHandle } from '@crypt/core';
import { appendEntry } from './entryStore';
import { isDescriptionValid, isTimestampValid } from './entryValidation';

export interface EntryFormProps {
  vault: VaultHandle;
  /** Called after an entry is stored so the list can refresh. */
  onSaved?: () => void;
}

/** Current local date and time in the datetime-local format (YYYY-MM-DDTHH:mm). */
function nowForInput(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

export function EntryForm({ vault, onSaved }: EntryFormProps) {
  const [timestamp, setTimestamp] = useState(nowForInput);
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const problems: string[] = [];
    if (!isDescriptionValid(description)) problems.push('Error: description is required');
    if (!isTimestampValid(timestamp)) problems.push('Error: timestamp is invalid');
    setErrors(problems);
    if (problems.length > 0) return;

    setBusy(true);
    try {
      await appendEntry(vault, { timestamp, description, location });
    } catch {
      setErrors(['Error: The entry was not saved']);
      setBusy(false);
      return;
    }
    setDescription('');
    setLocation('');
    setTimestamp(nowForInput());
    setBusy(false);
    onSaved?.();
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="entry-form">
      <div>
        <label htmlFor="entry-timestamp">Date and time</label>
        <input
          id="entry-timestamp"
          type="datetime-local"
          value={timestamp}
          onChange={(e) => setTimestamp(e.target.value)}
        />
      </div>
      <div>
        <label htmlFor="entry-description">Description</label>
        <textarea
          id="entry-description"
          rows={4}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div>
        <label htmlFor="entry-location">Location (optional)</label>
        <input
          id="entry-location"
          type="text"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
        />
      </div>
      <div role="alert" className="entry-form-errors">
        {errors.map((message) => (
          <p key={message}>{message}</p>
        ))}
      </div>
      <button type="submit" disabled={busy}>
        Add
      </button>
    </form>
  );
}
