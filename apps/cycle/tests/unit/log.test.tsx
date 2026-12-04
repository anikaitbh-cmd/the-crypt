/**
 * Unit tests for the unlocked log (src/log/Log.tsx, DayForm.tsx, dayRecordStore.ts).
 * Uses fake-indexeddb and a reduced PBKDF2 iteration count over a real vault, with spies on the handle.
 * Requirements 6.6, 6.7, 6.8, 6.12-6.17, 7.1, 8.1-8.3.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { openVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { Log } from '../../src/log/Log';
import { loadAllDayRecords, saveDayRecord } from '../../src/log/dayRecordStore';
import { SYMPTOMS } from '../../src/log/dayRecordTypes';
import type { DayRecord } from '../../src/log/dayRecordTypes';

const PASSPHRASE = 'correct horse battery staple';
const TODAY = new Date(2024, 4, 15); // 15 May 2024, local time
const TODAY_KEY = '2024-05-15';

let counter = 0;
let vault: VaultHandle;

beforeEach(async () => {
  counter += 1;
  vault = openVault(`cycle-log-unit-${counter}`, { iterations: 1_000 });
  await vault.unlock(PASSPHRASE);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await vault.exorcise().catch(() => undefined);
});

function sample(overrides: Partial<DayRecord> = {}): DayRecord {
  return { dateKey: TODAY_KEY, flowLevel: 'light', moodRating: 3, symptoms: [], ...overrides };
}

async function renderLog() {
  const view = render(<Log vault={vault} onErased={() => {}} today={TODAY} />);
  // The form prefill and the grid load both call list(); wait for the form to settle.
  await screen.findByRole('button', { name: 'Save' });
  await waitFor(() => expect(screen.getByLabelText('Date')).toHaveProperty('value', TODAY_KEY));
  return view;
}

async function chooseMoodAndSave(rating: number) {
  fireEvent.click(screen.getByLabelText(String(rating)));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText(/^Saved entry for /);
}

describe('Log opening state', () => {
  it('shows the current month grid on open (7.1)', async () => {
    await renderLog();
    expect(screen.getByRole('heading', { level: 2, name: 'May 2024' })).toBeTruthy();
    expect(document.querySelectorAll('.month-grid-cell')).toHaveLength(31);
  });

  it('has an Erase_Control and no single-record delete control (8.1, 8.2)', async () => {
    await renderLog();
    expect(screen.getAllByRole('button', { name: 'Erase everything' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /delete|remove|clear/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /delete|remove/i })).toBeNull();
  });

  it('asks for the passphrase when the Erase_Control is activated (8.3)', async () => {
    await renderLog();
    expect(screen.queryByLabelText('Passphrase')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Erase everything' }));
    expect(screen.getByLabelText('Passphrase')).toBeTruthy();
  });
});

describe('Symptom checkboxes', () => {
  it('offers the six symptoms, all unchecked for a date with no record (6.13, 6.14)', async () => {
    await renderLog();
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((box) => box.value)).toEqual([...SYMPTOMS]);
    expect(boxes).toHaveLength(6);
    for (const box of boxes) expect(box.checked).toBe(false);
    for (const symptom of SYMPTOMS) {
      expect(screen.getByLabelText(new RegExp(`^${symptom}$`, 'i'))).toBeTruthy();
    }
  });

  it('saves symptoms: [] when none are checked (6.16)', async () => {
    await renderLog();
    const put = vi.spyOn(vault, 'put');
    await chooseMoodAndSave(4);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toMatchObject({ dateKey: TODAY_KEY, symptoms: [] });
    const stored = await loadAllDayRecords(vault);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.symptoms).toEqual([]);
  });

  it('saves each checked symptom once (6.17)', async () => {
    await renderLog();
    fireEvent.click(screen.getByLabelText(/^cramps$/i));
    fireEvent.click(screen.getByLabelText(/^acne$/i));
    await chooseMoodAndSave(2);
    const stored = await loadAllDayRecords(vault);
    expect([...stored[0]!.symptoms].sort()).toEqual(['acne', 'cramps']);
  });
});

describe('Saving', () => {
  it('shows a text confirmation after saving (6.12)', async () => {
    await renderLog();
    await chooseMoodAndSave(5);
    expect(screen.getByRole('status').textContent).toBe(`Saved entry for ${TODAY_KEY}`);
  });

  it('lists once, then puts without an id key for a new date (6.6, 6.8)', async () => {
    await renderLog();
    const list = vi.spyOn(vault, 'list');
    const put = vi.spyOn(vault, 'put');
    list.mockClear();
    fireEvent.click(screen.getByLabelText('3'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/^Saved entry for /);
    // The post-save refresh of the grid also lists, so check the save's own call order.
    expect(put).toHaveBeenCalledTimes(1);
    const putOrder = put.mock.invocationCallOrder[0]!;
    const listsBeforePut = list.mock.invocationCallOrder.filter((order) => order < putOrder);
    expect(listsBeforePut).toHaveLength(1);
    expect(Object.keys(put.mock.calls[0]![0])).not.toContain('id');
  });

  it('calls list() exactly once when saving through the store (6.6)', async () => {
    const list = vi.spyOn(vault, 'list');
    const put = vi.spyOn(vault, 'put');
    await saveDayRecord(vault, sample());
    expect(list).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    expect('id' in (put.mock.calls[0]![0] as object)).toBe(false);
  });

  it('puts with the existing record id for an existing date (6.7)', async () => {
    await saveDayRecord(vault, sample({ flowLevel: 'light' }));
    const [existing] = await loadAllDayRecords(vault);
    const put = vi.spyOn(vault, 'put');
    await saveDayRecord(vault, sample({ flowLevel: 'heavy', moodRating: 5 }));
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toMatchObject({ id: existing!.id, flowLevel: 'heavy' });
    const stored = await loadAllDayRecords(vault);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.id).toBe(existing!.id);
    expect(stored[0]!.moodRating).toBe(5);
  });

  it('serializes overlapping saves for the same new date into one record', async () => {
    await Promise.all([
      saveDayRecord(vault, sample({ moodRating: 1 })),
      saveDayRecord(vault, sample({ moodRating: 4 })),
    ]);
    const stored = await loadAllDayRecords(vault);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.moodRating).toBe(4);
  });
});
