const DATE_PART = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const TIME_PART = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });

/** Formats a stored timestamp for people, e.g. "Fri, Dec 4 · 11:23 AM". Returns the input if it is not a date. */
export function formatTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${DATE_PART.format(date)} · ${TIME_PART.format(date)}`;
}
