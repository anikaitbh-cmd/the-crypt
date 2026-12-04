/**
 * P6.4: taps on interactive elements never trigger QuickExit; three taps on
 * empty background within the window always do.
 * Requirement: 6.7
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { QuickExit } from '../../src/components/QuickExit.js';
import type { VaultHandle } from '../../src/vault.js';

const INTERACTIVE_MARKUP = [
  '<button>b</button>',
  '<a href="#x">a</a>',
  '<input aria-label="i" />',
  '<select aria-label="s"><option>1</option></select>',
  '<textarea aria-label="t"></textarea>',
  '<label>l</label>',
  '<div role="button" tabindex="0">rb</div>',
  '<div role="checkbox" aria-checked="false" tabindex="0">rc</div>',
  '<div role="radio" aria-checked="false" tabindex="0">rr</div>',
  '<div contenteditable="true">ce</div>',
  '<button><span class="inner">nested</span></button>',
  '<label><span class="inner">nested</span></label>',
];

function tapOn(target: Element): void {
  const event = new Event('pointerdown', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'isPrimary', { value: true });
  target.dispatchEvent(event);
}

/** Mounts QuickExit beside the markup and returns the exit spy and the target elements. */
function setup(markup: string[]) {
  const lock = vi.fn();
  const onExit = vi.fn();
  const vault = { lock } as unknown as VaultHandle;
  const host = document.createElement('div');
  host.innerHTML = markup.map((m) => `<div class="cell">${m}</div>`).join('');
  document.body.appendChild(host);
  render(<QuickExit vault={vault} onExit={onExit} />);
  const targets = Array.from(host.querySelectorAll('.cell')).map(
    (cell) => cell.querySelector('.inner') ?? (cell.firstElementChild as Element),
  );
  return { lock, onExit, targets, host };
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('QuickExit taps (P6.4)', () => {
  it('any sequence of taps on interactive elements never exits', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: INTERACTIVE_MARKUP.length - 1 }), { minLength: 1, maxLength: 30 }),
        fc.array(fc.integer({ min: 0, max: 200 }), { minLength: 30, maxLength: 30 }),
        (indexes, gaps) => {
          const { lock, onExit, targets } = setup(INTERACTIVE_MARKUP);
          let now = 1_000;
          vi.spyOn(Date, 'now').mockImplementation(() => now);
          indexes.forEach((index, i) => {
            tapOn(targets[index]!);
            now += gaps[i]!;
          });
          const exited = onExit.mock.calls.length + lock.mock.calls.length;
          cleanup();
          document.body.innerHTML = '';
          return exited === 0;
        },
      ),
      { numRuns: 50 },
    );
  });

  it('interactive taps do not count toward a later background triple-tap', () => {
    const { onExit, targets } = setup(INTERACTIVE_MARKUP);
    vi.spyOn(Date, 'now').mockImplementation(() => 5_000);
    tapOn(targets[0]!);
    tapOn(targets[1]!);
    tapOn(document.body);
    tapOn(document.body);
    expect(onExit).not.toHaveBeenCalled();
    tapOn(document.body);
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('three background taps within the window always exit', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 2 }),
        (gapOne, gapTwo, backgroundKind) => {
          const { lock, onExit, host } = setup(INTERACTIVE_MARKUP);
          const background = [document.body, host, document.documentElement][backgroundKind]!;
          let now = 1_000;
          vi.spyOn(Date, 'now').mockImplementation(() => now);
          tapOn(background);
          now += gapOne;
          tapOn(background);
          now += gapTwo;
          tapOn(background);
          const result = onExit.mock.calls.length === 1 && lock.mock.calls.length === 1;
          cleanup();
          document.body.innerHTML = '';
          return result;
        },
      ),
      { numRuns: 50 },
    );
  });
});
