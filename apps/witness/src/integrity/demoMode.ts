/** Demo mode is active only when the `demo` query parameter is exactly "1". */
export function isDemoMode(search: string): boolean {
  return new URLSearchParams(search).get('demo') === '1';
}
