/**
 * QuickExit: Esc key or triple-tap returns the app to the decoy.
 *
 * On trigger it calls `vault.lock()` synchronously (drops every key and
 * plaintext reference, no IndexedDB access), then `onExit()` so the parent
 * resets to the decoy. It never calls exorcise: the vault on disk stays intact.
 *
 * Triple-tap counts only taps on empty background. Taps whose target is inside
 * an interactive element (button, a, input, select, textarea, label, role
 * button/checkbox/radio, contenteditable) are ignored.
 *
 * Requirements: 6.4, 6.6, 6.7
 */

import { useEffect, useRef } from 'react';
import type { VaultHandle } from '../vault.js';
import { isInteractiveTarget } from './interactiveTarget.js';

/** Number of taps that triggers a quick exit. */
const TAP_COUNT = 3;
/** All taps must land within this many milliseconds of the first. */
const TAP_WINDOW_MS = 800;

export interface QuickExitProps {
  vault: VaultHandle;
  onExit: () => void;
}

export function QuickExit({ vault, onExit }: QuickExitProps): null {
  // Keep the latest callback without re-registering listeners on every render.
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  useEffect(() => {
    const trigger = (): void => {
      vault.lock();
      onExitRef.current();
      // The decoy opens at the top, not wherever the real app was scrolled to.
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // Capture phase: stop the real app from handling or swallowing Esc.
      event.preventDefault();
      event.stopPropagation();
      trigger();
    };

    // Timestamps of recent primary taps; no timers needed.
    let taps: number[] = [];

    const onPointerDown = (event: PointerEvent): void => {
      if (!event.isPrimary) return;
      // Taps on the app's own controls are normal use, not a panic gesture.
      if (isInteractiveTarget(event.target)) return;
      const now = Date.now();
      taps = taps.filter((time) => now - time <= TAP_WINDOW_MS);
      taps.push(now);
      if (taps.length >= TAP_COUNT) {
        taps = [];
        trigger();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [vault]);

  return null;
}
