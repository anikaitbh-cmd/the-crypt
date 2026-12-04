/**
 * Accessibility tests for the Witness app (WCAG 2.2 AA): axe-core audits of the
 * Calculator, Setup Screen, Log and Integrity View, the live region that announces
 * integrity results, the reduced-motion rule, and CSS color-pair contrast.
 *
 * **Validates: Requirements 12.1, 12.2, 12.5, 12.6, 12.7, 12.8, 12.9, 12.10**
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { computeEntryHash, GENESIS_HASH } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { Calculator } from '../../src/calculator/Calculator';
import { SetupScreen } from '../../src/setup/SetupScreen';
import { Log } from '../../src/log/Log';
import { IntegrityView } from '../../src/integrity/IntegrityView';
import type { Entry } from '../../src/log/entryTypes';

const CSS = readFileSync(resolve(import.meta.dirname, '../../src/app.css'), 'utf8');

async function buildChain(count: number): Promise<Entry[]> {
  const entries: Entry[] = [];
  let previousHash = GENESIS_HASH;
  for (let i = 1; i <= count; i += 1) {
    const content = {
      seq: i,
      timestamp: `2024-02-0${i}T10:00:00.000Z`,
      description: `incident number ${i}`,
      location: i === 1 ? 'Main street' : '',
    };
    const hash = await computeEntryHash(content, previousHash);
    entries.push({ id: `id-${i}`, ...content, hash });
    previousHash = hash;
  }
  return entries;
}

function makeVault(entries: Entry[] = []): VaultHandle {
  return {
    list: async () => entries,
    unlock: async () => undefined,
  } as unknown as VaultHandle;
}

/**
 * jsdom has no layout engine, so axe's `color-contrast` rule cannot compute results
 * there. It is the only rule disabled; contrast is tested from the CSS variables below.
 */
async function expectNoAxeViolations(container: Element): Promise<void> {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

beforeEach(() => {
  // jsdom has no canvas; axe's icon-ligature check probes it and jsdom logs a "not implemented" error.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  // Node defines its own global localStorage, which is unusable without a backing file.
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('axe-core', () => {
  it('Calculator has no violations', async () => {
    const { container } = render(
      <Calculator vault={makeVault()} onUnlocked={() => {}} setupComplete />,
    );
    await expectNoAxeViolations(container);
  });

  it('Setup Screen has no violations', async () => {
    const { container } = render(<SetupScreen vault={makeVault()} onComplete={() => {}} />);
    await expectNoAxeViolations(container);
  });

  it('Log with an entry has no violations', async () => {
    const chain = await buildChain(2);
    const { container } = render(<Log vault={makeVault(chain)} demo={false} onErased={() => {}} />);
    await screen.findByText('incident number 1');
    await expectNoAxeViolations(container);
  });

  it('Integrity View (intact) has no violations', async () => {
    const chain = await buildChain(3);
    const { container } = render(<IntegrityView vault={makeVault(chain)} demo />);
    await screen.findByText('Chain intact');
    await expectNoAxeViolations(container);
  });

  it('Integrity View (broken) has no violations', async () => {
    const chain = await buildChain(3);
    const tampered = chain.map((e) => (e.seq === 2 ? { ...e, description: 'edited' } : e));
    const { container } = render(<IntegrityView vault={makeVault(tampered)} demo />);
    await screen.findByText(/first broken link/i);
    await expectNoAxeViolations(container);
  });
});

describe('live region announcements', () => {
  it('Integrity View result sits inside an aria-live region (intact)', async () => {
    const chain = await buildChain(2);
    render(<IntegrityView vault={makeVault(chain)} />);
    const result = await screen.findByText('Chain intact');
    expect(result.closest('[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="alert"]')).not.toBeNull();
  });

  it('Integrity View result sits inside an aria-live region (broken)', async () => {
    const chain = await buildChain(2);
    const tampered = chain.map((e) => (e.seq === 1 ? { ...e, description: 'edited' } : e));
    render(<IntegrityView vault={makeVault(tampered)} />);
    const result = await screen.findByText(/first broken link/i);
    expect(result.closest('[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="alert"]')).not.toBeNull();
  });

  it('the live region exists before the result so changes are announced', async () => {
    const chain = await buildChain(1);
    const { container } = render(<IntegrityView vault={makeVault(chain)} />);
    // Present while still checking, i.e. before the result text appears.
    expect(container.querySelector('[aria-live]')).not.toBeNull();
    await screen.findByText('Chain intact');
  });

  it('Calculator display is a polite live region', () => {
    render(<Calculator vault={makeVault()} onUnlocked={() => {}} setupComplete />);
    expect(screen.getByLabelText('Display').getAttribute('aria-live')).toBe('polite');
  });
});

describe('app.css', () => {
  it('disables transitions and animations under prefers-reduced-motion: reduce', () => {
    const match = /@media \(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?\})\s*\}/.exec(CSS);
    expect(match).not.toBeNull();
    const body = match![1]!;
    expect(body).toMatch(/animation:\s*none/);
    expect(body).toMatch(/transition:\s*none/);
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
