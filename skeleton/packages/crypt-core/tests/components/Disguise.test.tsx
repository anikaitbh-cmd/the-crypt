/**
 * Example tests for Disguise and QuickExit (React layer).
 * Requirements: 6.1–6.6
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { Disguise } from '../../src/components/Disguise.js';
import type { GestureConfig } from '../../src/components/Disguise.js';
import { openVault } from '../../src/vault.js';
import type { VaultHandle } from '../../src/vault.js';

const PASS = 'correct horse';
const TITLE = 'Calculator';
const GESTURE: GestureConfig = { type: 'tap-sequence', taps: 3, withinMs: 1000 };

let counter = 0;
let handles: VaultHandle[] = [];

function newVault(): VaultHandle {
  counter += 1;
  const v = openVault(`components-${counter}-${Math.random().toString(36).slice(2)}`, {
    iterations: 1_000,
  });
  handles.push(v);
  return v;
}

function renderApp(vault: VaultHandle) {
  return render(
    <Disguise
      vault={vault}
      decoyTitle={TITLE}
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

async function unlockViaUi(): Promise<void> {
  const input = await openPrompt();
  fireEvent.change(input, { target: { value: PASS } });
  fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
  await screen.findByTestId('real-app');
}

/** jsdom has no PointerEvent, so build a pointerdown Event carrying `isPrimary`. */
function tap(): void {
  const event = new Event('pointerdown', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'isPrimary', { value: true });
  document.body.dispatchEvent(event);
}

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  for (const h of handles) await h.exorcise();
  handles = [];
});

describe('Disguise unlock flow', () => {
  it('renders the decoy first with no real app or prompt', () => {
    renderApp(newVault());
    expect(screen.getByTestId('decoy')).toBeTruthy();
    expect(screen.queryByTestId('real-app')).toBeNull();
    expect(screen.queryByLabelText('Code')).toBeNull();
  });

  it('gesture opens a labeled prompt and the correct passphrase mounts the real app', async () => {
    renderApp(newVault());
    const input = await openPrompt();
    expect(input.type).toBe('password');
    fireEvent.change(input, { target: { value: PASS } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByTestId('real-app')).toBeTruthy();
    expect(screen.queryByTestId('decoy')).toBeNull();
    expect(screen.queryByLabelText('Code')).toBeNull();
  });
});

describe('Disguise cancel and failure', () => {
  it('cancel returns to the decoy with no residual DOM', async () => {
    renderApp(newVault());
    await openPrompt();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('decoy')).toBeTruthy();
    expect(screen.queryByTestId('real-app')).toBeNull();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(screen.queryByLabelText('Code')).toBeNull();
  });

  it('wrong passphrase returns to the decoy with a generic hint and no history entry', async () => {
    const vault = newVault();
    await vault.unlock(PASS);
    vault.lock();
    renderApp(vault);
    const before = history.length;

    const input = await openPrompt();
    fireEvent.change(input, { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));

    const hint = await screen.findByRole('status');
    expect(hint.textContent).toBe("Couldn't open");
    expect(hint.textContent).not.toMatch(/passphrase|password|decrypt|corrupt|wrong/i);
    expect(screen.getByTestId('decoy')).toBeTruthy();
    expect(screen.queryByTestId('real-app')).toBeNull();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(history.length).toBe(before);
  });
});

describe('tab title', () => {
  it('equals the decoy title in every mode and after unmount', async () => {
    document.title = 'something else';
    const view = renderApp(newVault());
    expect(document.title).toBe(TITLE); // decoy

    await openPrompt();
    expect(document.title).toBe(TITLE); // prompt

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.title).toBe(TITLE); // after cancel

    await unlockViaUi();
    expect(document.title).toBe(TITLE); // unlocked

    fireEvent.keyDown(window, { key: 'Escape' });
    await screen.findByTestId('decoy');
    expect(document.title).toBe(TITLE); // after quick exit

    document.title = 'changed';
    view.unmount();
    expect(document.title).toBe(TITLE); // after unmount
  });
});

describe('Disguise onExternalUnlock', () => {
  // Requirement 3.8
  function renderWithExternal(vault: VaultHandle, onExternalUnlock?: (r: () => void) => void) {
    return render(
      <Disguise
        vault={vault}
        decoyTitle={TITLE}
        gesture={GESTURE}
        decoy={
          <div data-testid="decoy">
            <button type="button">1</button>
          </div>
        }
        realApp={<div data-testid="real-app">secret</div>}
        {...(onExternalUnlock ? { onExternalUnlock } : {})}
      />,
    );
  }

  it('is called once on mount, and the registered callback mounts the real app and QuickExit', async () => {
    const vault = newVault();
    await vault.unlock(PASS);
    let request: (() => void) | undefined;
    const spy = vi.fn((r: () => void) => {
      request = r;
    });
    renderWithExternal(vault, spy);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('real-app')).toBeNull();

    act(() => request!());
    expect(await screen.findByTestId('real-app')).toBeTruthy();
    expect(screen.queryByTestId('decoy')).toBeNull();
    expect(document.title).toBe(TITLE);

    // QuickExit is mounted: Esc locks the vault and returns the decoy.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(vault.state).toBe('locked');
    await screen.findByTestId('decoy');
    expect(screen.queryByTestId('real-app')).toBeNull();
  });

  it('keeps the gesture and prompt flow unchanged when the prop is omitted', async () => {
    renderWithExternal(newVault());
    expect(screen.getByTestId('decoy')).toBeTruthy();
    expect(screen.queryByLabelText('Code')).toBeNull();
    await unlockViaUi();
    expect(screen.queryByTestId('decoy')).toBeNull();
  });
});

describe('QuickExit', () => {
  it('Esc locks the vault, unmounts the real app, returns the decoy, and keeps data on disk', async () => {
    const vault = newVault();
    await vault.unlock(PASS);
    await vault.put({ id: 'r1', note: 'kept' });
    vault.lock();
    renderApp(vault);
    await unlockViaUi();
    expect(vault.state).toBe('unlocked');

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(vault.state).toBe('locked');
    await waitFor(() => expect(screen.queryByTestId('real-app')).toBeNull());
    expect(screen.getByTestId('decoy')).toBeTruthy();

    await vault.unlock(PASS);
    expect(await vault.get('r1')).toEqual({ id: 'r1', note: 'kept' });
  });

  it('three taps within 800 ms exit to the decoy and keep data on disk', async () => {
    const vault = newVault();
    await vault.unlock(PASS);
    await vault.put({ id: 'r1', note: 'kept' });
    vault.lock();
    renderApp(vault);
    await unlockViaUi();

    let now = 10_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    tap();
    now += 300;
    tap();
    now += 300;
    tap();

    expect(vault.state).toBe('locked');
    await waitFor(() => expect(screen.queryByTestId('real-app')).toBeNull());
    expect(screen.getByTestId('decoy')).toBeTruthy();

    await vault.unlock(PASS);
    expect(await vault.get('r1')).toEqual({ id: 'r1', note: 'kept' });
  });

  it('three taps spread over more than 800 ms do not exit', async () => {
    const vault = newVault();
    renderApp(vault);
    await unlockViaUi();

    let now = 50_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    tap();
    now += 500;
    tap();
    now += 500;
    await act(async () => {
      tap();
    });

    expect(vault.state).toBe('unlocked');
    expect(screen.getByTestId('real-app')).toBeTruthy();
  });
});
