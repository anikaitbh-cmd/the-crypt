import type { VaultHandle } from '@crypt/core';
import type { DateKey, DayRecord, StoredDayRecord } from './dayRecordTypes';

/** Every stored Day_Record, each with its vault-assigned Record_Id. */
export async function loadAllDayRecords(vault: VaultHandle): Promise<StoredDayRecord[]> {
  const records = (await vault.list()) as unknown as StoredDayRecord[];
  // Defensive: a record without a symptoms array reads as having none.
  return records.map((record) =>
    Array.isArray(record.symptoms) ? record : { ...record, symptoms: [] },
  );
}

/** Returns the record for a date by scanning vault.list(); undefined when none matches. */
export async function loadDayRecord(
  vault: VaultHandle,
  dateKey: DateKey,
): Promise<StoredDayRecord | undefined> {
  const all = await loadAllDayRecords(vault);
  return all.find((record) => record.dateKey === dateKey);
}

/** List-and-match save: reuse the existing Record_Id, else create with a random one. */
async function saveNow(vault: VaultHandle, record: DayRecord): Promise<void> {
  const existing = await loadDayRecord(vault, record.dateKey);
  if (existing !== undefined) {
    await vault.put({ ...record, id: existing.id });
  } else {
    // No id field: put() assigns a random Record_Id. Never derive one from dateKey.
    await vault.put({ ...record });
  }
}

let queue: Promise<void> = Promise.resolve();

/**
 * Saves are serialized so overlapping saves for a new date cannot create two records.
 * Errors (including VaultLockedError and VaultExorcisedError) reach the caller unchanged.
 */
export function saveDayRecord(vault: VaultHandle, record: DayRecord): Promise<void> {
  const run = queue.then(() => saveNow(vault, record));
  queue = run.catch(() => undefined);
  return run;
}
