// A Rev's title on the system's media card. Pure (scripts/test-media-keys.mjs tests it).

/** The longest title of a Rev on the system's media card. */
export const CARD_TITLE_MAX = 100;

/**
 * The title of a Rev on the system's media card (lock screen, notification): the first line of
 * its words (a mention as @name), or "Rev by <name>" when it has none.
 */
export function revCardTitle(caption: string, name: string): string {
  const line = caption
    .split('\n')
    .map((l) =>
      l
        .replace(/@\{([^}]+)\}/g, '@$1')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .find(Boolean);
  if (!line) return `Rev by ${name}`;
  return line.length > CARD_TITLE_MAX
    ? `${line.slice(0, CARD_TITLE_MAX - 1).trimEnd()}…`
    : line;
}
