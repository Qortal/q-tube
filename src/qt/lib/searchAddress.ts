// The address of a search typed in the search box.

/** What is chosen on the results page: Videos, Channels or Playlists, Deep, the categories and Deep's filters. */
const CHOICES = ['tab', 'mode', 'cat', 'type', 'genre', 'yf', 'yt', 'len', 'ch'] as const;

/** `on`: the results page's own address, if that is where it was typed: other words keep what is chosen there. */
export function searchAddress(words: string, on: URLSearchParams | null, deep = false): string {
  const next = new URLSearchParams({ q: words });
  for (const k of CHOICES) {
    const v = on?.get(k);
    if (v) next.set(k, v);
  }
  if (deep) next.set('mode', 'deep');
  // Deep has no tabs.
  if (next.get('mode') === 'deep') next.delete('tab');
  return `/search?${next}`;
}
