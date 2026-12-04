/**
 * Accessibility tests for Disguise (WCAG 2.2 AA): axe-core rules, keyboard flow
 * with real user-event sequences, focus ring, labels, 44px targets, contrast,
 * and prefers-reduced-motion.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { Disguise } from '../../src/components/Disguise.js';
import type { GestureConfig } from '../../src/components/Disguise.js';
import { openVault } from '../../src/vault.js';
import type { VaultHandle } from '../../src/vault.js';

const PASS = 'correct horse';
const GESTURE: GestureConfig = { type: 'tap-sequence', taps: 3, withinMs: 1000 };

let counter = 0;
let handles: VaultHandle[] = [];

function newVault(): VaultHandle {
  counter += 1;
  const v = openVault(`a11y-${counter}-${Math.random().toString(36).slice(2)}`, { iterations: 1_000 });
  handles.push(v);
  return v;
}

function renderApp(vault: VaultHandle) {
  return render(
    <Disguise
      vault={vault}
      decoyTitle="Calculator"
      gesture={GESTURE}
      decoy={
        <div data-testid="decoy">
          <button type="button">1</button>
        </div>
      }
      realApp={<div data-testid="real-app">secret</div>}
    />,
  );
}

function doGesture(): void {
  const decoy = screen.getByTestId('decoy');
  for (let i = 0; i < 3; i++) fireEvent.pointerDown(decoy);
}

async function openPrompt(): Promise<HTMLInputElement> {
  doGesture();
  return (await screen.findByLabelText('Code')) as HTMLInputElement;
}

afterEach(async () => {
  cleanup();
  for (const h of handles) await h.exorcise();
  handles = [];
});

/**
 * jsdom has no layout engine, so axe's `color-contrast` rule cannot compute
 * results there. It is the only rule disabled; contrast is tested separately
 * below from the declared colors.
 */
async function expectNoAxeViolations(container: Element): Promise<void> {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

describe('axe-core', () => {
  it('decoy has no violations', async () => {
    const { container } = renderApp(newVault());
    await expectNoAxeViolations(container);
  });

  it('open passphrase prompt has no violations', async () => {
    const { container } = renderApp(newVault());
    await openPrompt();
    await expectNoAxeViolations(container);
  });

  it('wrong-passphrase hint state has no violations', async () => {
    const vault = newVault();
    await vault.unlock(PASS);
    vault.lock();
    const { container } = renderApp(vault);
    const user = userEvent.setup();
    await openPrompt();
    await user.keyboard('wrong{Enter}');
    await screen.findByRole('status');
    await expectNoAxeViolations(container);
  });
});

describe('keyboard flow (user-event)', () => {
  it('Tab moves through input, Unlock, Cancel with the prompt input focused first', async () => {
    renderApp(newVault());
    const user = userEvent.setup();
    const input = await openPrompt();
    expect(document.activeElement).toBe(input);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Unlock' }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('typing a passphrase and pressing Enter unlocks', async () => {
    renderApp(newVault());
    const user = userEvent.setup();
    await openPrompt();
    await user.keyboard(`${PASS}{Enter}`);
    expect(await screen.findByTestId('real-app')).toBeTruthy();
  });

  it('Escape in the unlocked app returns to the decoy and locks the vault', async () => {
    const vault = newVault();
    renderApp(vault);
    const user = userEvent.setup();
    await openPrompt();
    await user.keyboard(`${PASS}{Enter}`);
    await screen.findByTestId('real-app');
    await user.keyboard('{Escape}');
    expect(await screen.findByTestId('decoy')).toBeTruthy();
    expect(vault.state).toBe('locked');
  });
});

describe('declared styles', () => {
  async function promptCss(): Promise<string> {
    renderApp(newVault());
    await openPrompt();
    // The styles live in a stylesheet (an inline <style> would break style-src 'self').
    expect(document.querySelector('style')).toBeNull();
    return readFileSync(resolve(import.meta.dirname, '../../src/components/disguise.css'), 'utf8');
  }

  it('prompt input has an associated label and targets are at least 44x44', async () => {
    const css = await promptCss();
    const input = screen.getByLabelText('Code');
    expect(document.querySelector(`label[for="${input.id}"]`)?.textContent).toBe('Code');
    expect(css).toMatch(/\.cc-form input,\.cc-form button\{[^}]*min-height:44px/);
    expect(css).toMatch(/\.cc-form input,\.cc-form button\{[^}]*min-width:44px/);
  });

  it('controls show a visible focus ring', async () => {
    const css = await promptCss();
    expect(css).toMatch(/\.cc-form input:focus-visible,\.cc-form button:focus-visible\{[^}]*outline:\s*[2-9]px solid/);
  });

  it('disables transitions and animations under prefers-reduced-motion', async () => {
    const css = await promptCss();
    expect(css).toMatch(/@media \(prefers-reduced-motion:reduce\)\{[^}]*transition:none[^}]*animation:none/);
  });

  it('text contrast of declared prompt colors is at least 4.5:1', async () => {
    const css = await promptCss();
    const rules = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g)).map((m) => ({
      selector: (m[1] ?? '').trim(),
      body: m[2] ?? '',
    }));
    const find = (selector: string, prop: string): string | undefined => {
      for (const r of rules) {
        if (r.selector !== selector) continue;
        const hit = new RegExp(`(?:^|;)${prop}:(#[0-9a-fA-F]{3,6})`).exec(r.body);
        if (hit) return hit[1];
      }
      return undefined;
    };
    const pairs: Array<[string, string]> = [
      ['.cc-form', '.cc-form'],
      ['.cc-form input', '.cc-form input'],
      ['.cc-unlock', '.cc-unlock'],
      ['.cc-cancel', '.cc-cancel'],
      ['.cc-hint', '.cc-hint'],
    ];
    for (const [fgSel, bgSel] of pairs) {
      const fg = find(fgSel, 'color');
      const bg = find(bgSel, 'background');
      expect(fg, `${fgSel} color`).toBeDefined();
      expect(bg, `${bgSel} background`).toBeDefined();
      expect(contrastRatio(fg!, bg!), `${fgSel} on ${bgSel}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

function luminance(hex: string): number {
  let h = hex.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio between two hex colors. */
function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
