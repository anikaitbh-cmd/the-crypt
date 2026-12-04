/** Decorative emoji for a forecast condition. The condition text always sits beside it. */
export function conditionIcon(condition: string): string {
  const text = condition.toLowerCase();
  if (text.includes('shower')) return '🌧️';
  if (text.includes('rain')) return '🌦️';
  if (text.includes('overcast')) return '☁️';
  if (text.includes('mostly sunny')) return '🌤️';
  if (text.includes('partly')) return '⛅';
  if (text.includes('sunny')) return '☀️';
  return '🌡️';
}
