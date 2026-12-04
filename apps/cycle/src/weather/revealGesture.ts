/** Minimum hold time, in milliseconds, that reveals the search field. */
export const REVEAL_HOLD_MS = 800;

/** True when a hold of `holdMs` milliseconds counts as the reveal gesture. */
export function isRevealed(holdMs: number): boolean {
  return holdMs >= REVEAL_HOLD_MS;
}

/** True for the keys that act as the keyboard alternative to a long press. */
export function isRevealKey(key: string): boolean {
  return key === 'Enter' || key === ' ' || key === 'Spacebar';
}

export interface HoldTimer {
  /** Begin a hold. Does nothing if a hold is already in progress. */
  start(): void;
  /** End the hold. A hold shorter than the threshold reveals nothing. */
  cancel(): void;
}

export interface HoldTimerOptions {
  onReveal: () => void;
  thresholdMs?: number;
}

/**
 * One timer shared by pointer press and Enter/Space keydown.
 * `onReveal` fires once the hold reaches the threshold, and not before.
 */
export function createHoldTimer(options: HoldTimerOptions): HoldTimer {
  const thresholdMs = options.thresholdMs ?? REVEAL_HOLD_MS;
  let handle: ReturnType<typeof setTimeout> | undefined;

  return {
    start() {
      if (handle !== undefined) return;
      handle = setTimeout(() => {
        handle = undefined;
        options.onReveal();
      }, thresholdMs);
    },
    cancel() {
      if (handle === undefined) return;
      clearTimeout(handle);
      handle = undefined;
    },
  };
}

export interface RevealHandlers {
  onPointerDown: () => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
  onKeyDown: (event: { key: string; preventDefault: () => void }) => void;
  onKeyUp: (event: { key: string }) => void;
  onBlur: () => void;
}

/**
 * Event handlers for the Temperature_Display. Pointer and keyboard holds
 * drive the same timer. Key auto-repeat does not restart the hold.
 */
export function createRevealHandlers(timer: HoldTimer): RevealHandlers {
  return {
    onPointerDown: () => timer.start(),
    onPointerUp: () => timer.cancel(),
    onPointerLeave: () => timer.cancel(),
    onPointerCancel: () => timer.cancel(),
    onKeyDown: (event) => {
      if (!isRevealKey(event.key)) return;
      // Stop Space from scrolling and Enter from activating anything else.
      event.preventDefault();
      timer.start();
    },
    onKeyUp: (event) => {
      if (isRevealKey(event.key)) timer.cancel();
    },
    onBlur: () => timer.cancel(),
  };
}
