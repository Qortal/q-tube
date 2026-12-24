// Ported from Subscreen src/utils/qortalLinks.ts @ ee4455e; keep in step with it.
// Rewritten for Q-Tube: the paths are Q-Tube's screen-mode routes, and links are plain
// qortal://APP/Q-Tube/... strings instead of qapp-core's createQortalLink.
import { APP_NAME } from '../../appName';
import { listingRef } from '../../threads';
import { SUBSCREEN_SERIES_BASE } from '../constants/qdn';
import { encodePathPart } from './html';

interface LinkRef {
  service: string;
  name: string;
  identifier: string;
}

/** `/title/<service>/<name>/<identifier>`: the same path as screenTitlePath in ../../subscreen.ts. */
export function titlePath(ref: { service: string; name: string; identifier: string }) {
  return `/title/${ref.service}/${encodePathPart(ref.name)}/${encodePathPart(ref.identifier)}`;
}

/** A publisher's Q-Tube channel. */
export function publisherPath(name: string) {
  return `/channel/${encodePathPart(name.trim())}`;
}

/** `/people/<displayName>`: the person page found by name. */
export function personPath(displayName: string) {
  return `/people/${encodePathPart(displayName.trim())}`;
}

export function qortalAppLink(path: string) {
  return `qortal://APP/${encodeURIComponent(APP_NAME)}${path.startsWith('/') ? path : `/${path}`}`;
}

/** A value in a link, without marks that end a link in a chat or a post (Grey's Anatomy). */
const queryValue = (value: string) =>
  encodePathPart(value).replace(/[!'()*]/g, (mark) => `%${mark.charCodeAt(0).toString(16)}`);

/**
 * `episode` (0-based index) opens that episode of a series. A series put together from several
 * publications is no resource, so its link also says what it is for cards in other apps: its name
 * (`title`) and the playlist or video that has its poster (`from`: `SERVICE/name/identifier`).
 */
export function titleQortalLink(
  ref: LinkRef,
  options?: {
    episode?: number;
    series?: { ref: LinkRef; title: string; posterRef?: LinkRef; sources?: LinkRef[] };
  }
) {
  const { episode, series } = options ?? {};
  const query: string[] = [];
  if (episode != null && Number.isInteger(episode) && episode >= 0) {
    query.push(`episode=${episode}`);
  }
  if (series && series.ref.identifier.startsWith(SUBSCREEN_SERIES_BASE)) {
    if (series.title.trim()) query.push(`title=${queryValue(series.title.trim())}`);
    const from = [series.posterRef, ...(series.sources ?? [])].find(
      (source) => source && !source.identifier.startsWith(SUBSCREEN_SERIES_BASE)
    );
    if (from) {
      const { service, name, identifier } = listingRef(from);
      query.push(`from=${queryValue(`${service}/${name}/${identifier}`)}`);
    }
  }
  return qortalAppLink(`${titlePath(ref)}${query.length ? `?${query.join('&')}` : ''}`);
}

export function publisherQortalLink(name: string) {
  return qortalAppLink(publisherPath(name));
}

export function personQortalLink(displayName: string) {
  return qortalAppLink(personPath(displayName));
}

function copyWithTextarea(text: string) {
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.left = '-9999px';
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand('copy');
  } finally {
    field.remove();
  }
}

/** Clipboard API first (allowed in Hub's frame), the textarea fallback for older WebViews. */
export async function copyText(text: string) {
  if (document.hasFocus() && navigator.clipboard?.writeText) {
    try {
      await Promise.race([
        navigator.clipboard.writeText(text),
        new Promise((_, reject) => window.setTimeout(() => reject(new Error('timeout')), 1500)),
      ]);
      return true;
    } catch {
      // Permission refused or a WebView without the API: try the old way.
    }
  }
  try {
    return copyWithTextarea(text);
  } catch {
    return false;
  }
}
