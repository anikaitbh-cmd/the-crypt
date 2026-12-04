/** False for an empty or whitespace-only description. */
export function isDescriptionValid(s: string): boolean {
  return s.trim().length > 0;
}

/** False for an empty string or any string Date cannot parse. */
export function isTimestampValid(s: string): boolean {
  if (s.trim().length === 0) return false;
  return !Number.isNaN(new Date(s).getTime());
}
