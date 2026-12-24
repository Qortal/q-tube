// The name this copy of Q-Tube is published under. Anyone can publish a copy under a name of their
// own: the same build knows by itself where it runs, so nothing has to be changed for it.
const w = window as Window & { _qdnName?: string; _qdnService?: string };

function published(): string | null {
  const fromPath = /^\/render\/APP\/([^/]+)/i.exec(location.pathname)?.[1];
  try {
    if (fromPath) return decodeURIComponent(fromPath);
  } catch {
    return null;
  }
  return w._qdnService?.toUpperCase() === 'APP' ? w._qdnName?.trim() || null : null;
}

export const Q_TUBE = 'Q-Tube';
const name = published();
/** The other name it is published under; null for Q-Tube itself, and for a preview. */
export const otherName: string | null = name && name.toLowerCase() !== Q_TUBE.toLowerCase() ? name : null;
/**
 * The name in links to titles and people. Videos, channels and playlists are always shared as
 * Q-Tube's: those open for everyone, whichever copy they came from.
 */
export const APP_NAME = otherName ?? Q_TUBE;

/** A link to something in Q-Tube opens in the copy that is in use. */
export const inThisApp = (link: string): string => (otherName ? link.replace(/^qortal:\/\/APP\/Q-Tube(?=[/?#]|$)/i, () => `qortal://APP/${encodeURIComponent(otherName)}`) : link);
