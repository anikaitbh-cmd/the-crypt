/**
 * Accessibility tests for the Cycle app (WCAG 2.2 AA): axe-core audits of the decoy Weather
 * screen (with and without the Search_Field), the Log day form, and the Month_Grid with logged
 * days, plus CSS color-pair contrast and the reduced-motion rule.
 *
 * **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 14.5**
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { openVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { Weather } from '../../src/weather/Weather';
import { Log } from '../../src/log/Log';
import { saveDayRecord } from '../../src/log/dayRecordStore';

const CSS = readFileSync(resolve(import.meta.dirname, '../../src/app.css'), 'utf8');
const TODAY = new Date(2024, 4, 15); // 15 May 2024, local time

let counter = 0;
let vault: VaultHandle;

/**
 * jsdom has no layout engine, so axe's `color-contrast` rule cannot compute results
 * there. It is the only rule disabled; contrast is tested from the CSS variables below.
 */
async function expectNoAxeViolations(container: Element): Promise<void> {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

beforeEach(async () => {
  // jsdom has no canvas; axe's icon-ligature check probes it and jsdom logs a "not implemented" error.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  counter += 1;
  vault = openVault(`cycle-a11y-${counter}`, { iterations: 1_000 });
  await vault.unlock('correct horse battery staple');
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await vault.exorcise().catch(() => undefined);
});

describe('axe-core', () => {
  it('Weather decoy has no violations', async () => {
    const { container } = render(<Weather vault={vault} onUnlocked={() => {}} onOpenSetup={() => {}} />);
    await expectNoAxeViolations(container);
  });

  it('Weather with the Search_Field revealed has no violations', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { container } = render(<Weather vault={vault} onUnlocked={() => {}} onOpenSetup={() => {}} />);
      const temperature = screen.getByRole('button', { name: /current temperature/i });
      fireEvent.pointerDown(temperature);
      act(() => {
        vi.advanceTimersByTime(800);
      });
      expect(screen.getByLabelText(/search for a location/i)).toBeTruthy();
      vi.useRealTimers();
      await expectNoAxeViolations(container);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Log day form has no violations', async () => {
    const { container } = render(<Log vault={vault} onErased={() => {}} today={TODAY} />);
    await screen.findByRole('button', { name: 'Save' });
    await waitFor(() => expect(screen.getByLabelText('Date')).toHaveProperty('value', '2024-05-15'));
    await expectNoAxeViolations(container);
  });

  it('Month_Grid with logged days has no violations', async () => {
    await saveDayRecord(vault, { dateKey: '2024-05-03', flowLevel: 'heavy', moodRating: 2, symptoms: ['cramps'] });
    await saveDayRecord(vault, { dateKey: '2024-05-10', flowLevel: 'light', moodRating: 4, symptoms: [] });
    const { container } = render(<Log vault={vault} onErased={() => {}} today={TODAY} />);
    await screen.findByRole('button', { name: 'Save' });
    await waitFor(() => expect(container.querySelectorAll('.month-grid-cell')).toHaveLength(31));
    await expectNoAxeViolations(container);
  });
});

describe('app.css', () => {
  it('disables transitions and animations under prefers-reduced-motion: reduce', () => {
    const match = /@media \(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?\})\s*\}/.exec(CSS);
    expect(match).not.toBeNull();
    expect(match![1]!).toMatch(/animation:\s*none/);
    expect(match![1]!).toMatch(/transition:\s*none/);
  });

  it('declares a visible focus indicator', () => {
    expect(CSS).toMatch(/:focus-visible\s*\{[^}]*outline:\s*[2-9]px solid/);
  });

  it('CSS variable color pairs have a contrast ratio of at least 4.5:1', () => {
    const vars = new Map<string, string>();
    for (const m of CSS.matchAll(/--color-([a-z-]+):\s*(#[0-9a-fA-F]{6})/g)) vars.set(m[1]!, m[2]!);
    const pairs: Array<[string, string]> = [
      ['text', 'bg'],
      ['text', 'surface'],
      ['muted', 'bg'],
      ['muted', 'surface'],
      ['accent', 'bg'],
      ['accent', 'surface'],
      ['on-accent', 'accent'],
      ['error', 'bg'],
      ['error', 'surface'],
    ];
    for (const [fg, bg] of pairs) {
      expect(vars.has(fg), `--color-${fg}`).toBe(true);
      expect(vars.has(bg), `--color-${bg}`).toBe(true);
      expect(contrastRatio(vars.get(fg)!, vars.get(bg)!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio between two 6-digit hex colors. */
function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
