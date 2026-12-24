// A video's link: written as the last line of its description ("Link: qortal://APP/…") under a
// line that is only "—", the same shape LinQ uses for its "Source:" lines. No new key in the
// listing: every Q-Tube shows the description (the original one makes qortal:// text clickable),
// and every editor keeps it. Premium also reads these lines back to show the links as buttons.

/** The longest link kept (Qortal Hub's limit for links on app pages). */
export const LINK_MAX = 300;

export type LinkCheck = { ok: true; url: string } | { ok: false; error: string };

export interface FooterLink {
  kind: 'qortal' | 'web';
  url: string;
  /** The text before the link on its line ("Link", "Source"), if any. */
  label: string | null;
}

/**
 * Characters that end a link in Premium's descriptions (lib/format URL_RE) or break the original
 * Q-Tube's link, percent-encoded: the host decodes them back, so the same page opens.
 */
const escapeEnds = (url: string) => url.replace(/["'()<>[\]]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const ok = (url: string): LinkCheck => ({ ok: true, url: escapeEnds(url) });
const no = (error: string): LinkCheck => ({ ok: false, error });

/** Spaces, line breaks and other control characters: a link has none. */
const hasControl = (s: string) => /\s/.test(s) || [...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
const JOIN = /^use-group\/action-join\/groupid-([1-9]\d{0,9})$/i;
const EVENT = /^use-group\/action-calendar\/groupid-([1-9]\d{0,9})\/eventid-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const PAGE = /^use-app-page\/(app|website)\/([^/?#]+)\/?$/i;
/** Qortal names are at most 40 characters. */
const NAME_MAX = 40;

const decode = (part: string): string | null => {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
};

/** What follows `qortal://`, written the way every Hub and GO version opens it. */
function qortalLink(rest: string): LinkCheck {
  if (!rest) return no('Add APP/ or WEBSITE/ and a name after qortal://');
  let m = JOIN.exec(rest);
  if (m) return ok(`qortal://use-group/action-join/groupid-${Number(m[1])}`);
  m = EVENT.exec(rest);
  if (m) return ok(`qortal://use-group/action-calendar/groupid-${Number(m[1])}/eventid-${m[2].toLowerCase()}`);
  m = PAGE.exec(rest);
  if (m) {
    const name = decode(m[2]);
    if (!name || name.length > NAME_MAX) return no('That is not a Qortal name.');
    return ok(`qortal://use-app-page/${m[1].toUpperCase()}/${encodeURIComponent(name)}`);
  }
  if (/^use-/i.test(rest)) return no('This kind of qortal:// link can’t be added here.');
  const cut = rest.search(/[?#]/);
  const path = (cut < 0 ? rest : rest.slice(0, cut)).replace(/\/+$/, '');
  const after = cut < 0 ? '' : rest.slice(cut);
  const [service, rawName, ...more] = path.split('/');
  if (!/^(app|website)$/i.test(service))
    return no(rawName === undefined ? 'Add APP/ or WEBSITE/ before the name, like qortal://APP/Q-Tube' : 'Start with qortal://APP/ or qortal://WEBSITE/');
  const name = rawName === undefined ? '' : decode(rawName);
  if (name === null) return no('This link has a broken %-code.');
  if (!name) return no(`Add the name after ${service.toUpperCase()}/`);
  if (name.length > NAME_MAX || /[/?#]/.test(name) || hasControl(name.replace(/ /g, ''))) return no('That is not a Qortal name.');
  for (const seg of more) {
    const part = decode(seg);
    if (part === null) return no('This link has a broken %-code.');
    // Hosts refuse paths that climb out of the app.
    if (part === '.' || part === '..') return no('A link can’t have . or .. in its path.');
  }
  return ok(`qortal://${service.toUpperCase()}/${encodeURIComponent(name)}${more.length ? `/${more.join('/')}` : ''}${after}`);
}

function webLink(text: string): LinkCheck {
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return no('That is not a link.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return no('Use a qortal:// or https:// link.');
  if (!url.hostname.includes('.')) return no('That is not a web address.');
  // https://qortal.org@example.com goes to example.com.
  if (url.username || url.password) return no('A link with a user name in it can’t be added.');
  return ok(url.toString());
}

/**
 * The link as it is written, or why it can't be: a qortal:// link (any case, or just
 * "APP/Name/…") with the protocol lowercase and APP or WEBSITE uppercase, or an http(s) web
 * address. Scripts, data and file links, spaces and over-long links are refused. An empty text is
 * "no link" for the caller to handle.
 */
export function normalizeLink(input: string): LinkCheck {
  // Zero-width and direction marks ride along with pasted text: they would make another name.
  const text = input.replace(/\p{Cf}/gu, '').trim();
  if (!text) return no('Add a link.');
  if (hasControl(text)) return no('A link has no spaces: write a space in a name as %20.');
  if (text.includes('\\')) return no('That is not a link.');
  let result: LinkCheck;
  if (/^qortal:/i.test(text)) result = qortalLink(text.replace(/^qortal:\/*/i, ''));
  else if (/^(app|website)\//i.test(text) || /^use-(group|app-page)\//i.test(text)) result = qortalLink(text);
  else result = webLink(text);
  if (result.ok && result.url.length > LINK_MAX) return no(`This link is too long (${LINK_MAX} characters at most).`);
  return result;
}

/** The link to publish from what was typed: none when it is empty or can't be used. */
export function linkOf(typed: string): string | null {
  const r = typed.trim() ? normalizeLink(typed) : null;
  return r?.ok ? r.url : null;
}

/** A line that is only "—": what comes after it is the description's footer. */
const isRule = (line: string) => line.trim() === '—';
const LINE = /^\s*(?:([^:\n]{1,40}):\s*)?((?:qortal|https?):\/\/\S+)\s*$/i;
/** Q-Tube's own line: the only one it ever replaces or takes away (never LinQ's "Source:" lines). */
const OWN_LINE = /^\s*Link:\s*(?:qortal|https?):\/\/\S+\s*$/i;
/** The links in the description's footer (the lines after its last "—" line), in order, each once. */
export function footerLinks(text: string): FooterLink[] {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--)
    if (isRule(lines[i])) {
      start = i;
      break;
    }
  if (start < 0) return [];
  const out: FooterLink[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(start + 1)) {
    const m = LINE.exec(line);
    if (!m) continue;
    const link = normalizeLink(m[2]);
    if (!link.ok) continue;
    const key = link.url.toLowerCase();
    // LinQ sometimes writes its app line twice.
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: /^qortal:/.test(link.url) ? 'qortal' : 'web', url: link.url, label: m[1]?.trim() || null });
  }
  return out;
}

/**
 * The description with its link as the last line: "Link: …" under a "—" line, or added to the
 * footer already there (LinQ's), always at the very end. The user's own "Link:" lines stay; only
 * the same link is not written twice. `null` takes every "Link:" line of the footer away. Doing it
 * twice gives the same text; with no link and no old line the text comes back unchanged.
 */
export function withFooterLink(text: string, link: string | null): string {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let rule = -1;
  for (let i = lines.length - 1; i >= 0; i--)
    if (isRule(lines[i])) {
      rule = i;
      break;
    }
  let removed = false;
  if (rule >= 0) {
    const tail = lines.slice(rule + 1);
    const kept = tail.filter((l) => (link ? l.trim() !== `Link: ${link}` : !OWN_LINE.test(l)));
    if (kept.length !== tail.length) {
      removed = true;
      lines.splice(rule + 1, tail.length, ...kept);
      // Only our line was under the "—": the footer goes with it.
      if (kept.every((l) => !l.trim())) {
        lines.length = rule;
        rule = -1;
      }
    }
  }
  if (!link && !removed) return text;
  const base = lines.join('\n').replace(/\s+$/, '');
  if (!link) return base;
  const line = `Link: ${link}`;
  if (rule >= 0) return `${base}\n${line}`;
  return base ? `${base}\n\n—\n${line}` : `—\n${line}`;
}

/** A short name for a link's button: "Q-Tube", "linqs › igorcoin", "Join group 42", "example.com". */
export function linkLabel(link: FooterLink): string {
  if (link.kind === 'web') {
    try {
      return new URL(link.url).hostname.replace(/^www\./, '');
    } catch {
      return link.url;
    }
  }
  const rest = link.url.replace(/^qortal:\/\//i, '');
  const join = JOIN.exec(rest);
  if (join) return `Join group ${join[1]}`;
  if (EVENT.test(rest)) return 'Group event';
  const page = PAGE.exec(rest);
  if (page) return `${decode(page[2]) ?? page[2]} page`;
  const [, name = '', first] = rest.split(/[?#]/)[0].split('/');
  const shown = decode(name) ?? name;
  const sub = first ? decode(first) ?? first : '';
  return sub ? `${shown} › ${sub}` : shown;
}
