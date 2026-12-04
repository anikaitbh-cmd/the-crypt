/**
 * Selector for elements a person operates on purpose. Taps inside one of these
 * never count toward the QuickExit triple-tap.
 */
export const INTERACTIVE_SELECTOR = [
  'button',
  'a',
  'input',
  'select',
  'textarea',
  'label',
  '[role="button"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[contenteditable]:not([contenteditable="false"])',
].join(',');

/** True when the event target is, or sits inside, an interactive element. */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest(INTERACTIVE_SELECTOR) !== null;
}
