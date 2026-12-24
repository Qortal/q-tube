// Subtitle text (SRT, WebVTT, ASS/SSA) → timed cues with only italic, bold and underline kept;
// and the clean text Q-Tube publishes. Based on Subscreen src/utils/subtitleCues.ts and
// srtWebVtt.ts @ ee4455e; changed: the format from the content, ASS tags stripped with italics
// kept, positions, hour-less times, and no markup ever reaching the page as HTML.

export interface Span {
  text: string;
  i?: boolean;
  b?: boolean;
  u?: boolean;
}
export interface Cue {
  start: number;
  end: number;
  lines: Span[][];
  top: boolean;
  align?: 'left' | 'center' | 'right';
}
export type SubFormat = 'srt' | 'vtt' | 'ass';

export const MAX_CUES = 20_000;
const MAX_CUE_CHARS = 500;
export const NO_CUES = 'No subtitle lines found in this file';

/** The format, from the content (the file name and type are only hints). */
export function formatOf(text: string): SubFormat {
  const head = text.replace(/^\uFEFF/, '').trimStart().slice(0, 2000);
  if (/^WEBVTT/.test(head)) return 'vtt';
  if (/^\[Script Info\]/im.test(head) || /^\[Events\]/im.test(text)) return 'ass';
  return 'srt';
}

const TS = String.raw`(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})`;
const TIMING = new RegExp(String.raw`^\s*${TS}\s*-->\s*${TS}(.*)$`);
const secs = (h: string | undefined, m: string, s: string, ms: string) => Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(ms.padEnd(3, '0')) / 1000;

// ---------------------------------------------------------------- inline markup → spans

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'", lrm: '‎', rlm: '‏' };
const decodeEntities = (s: string) => s.replace(/&(amp|lt|gt|nbsp|quot|apos|lrm|rlm);/g, (_, e: string) => ENTITIES[e]);

interface Parsed {
  lines: Span[][];
  top: boolean;
  align?: Cue['align'];
}

/** One cue's text as lines of spans. Every tag is dropped except i, b and u; text inside is kept. */
function parseInline(raw: string, ass: boolean): Parsed {
  const style = { i: false, b: false, u: false };
  const lines: Span[][] = [[]];
  let top = false;
  let align: Cue['align'];
  let chars = 0;
  const push = (text: string) => {
    if (!text || chars >= MAX_CUE_CHARS) return;
    const t = text.slice(0, MAX_CUE_CHARS - chars);
    chars += t.length;
    const line = lines[lines.length - 1];
    const last = line[line.length - 1];
    const s: Span = { text: t };
    if (style.i) s.i = true;
    if (style.b) s.b = true;
    if (style.u) s.u = true;
    if (last && !!last.i === !!s.i && !!last.b === !!s.b && !!last.u === !!s.u) last.text += t;
    else line.push(s);
  };
  const text = (s: string) => {
    const body = ass ? s : decodeEntities(s);
    const parts = body.replace(/\\h/g, ' ').split(/\\N|\\n|\n/);
    parts.forEach((p, k) => {
      if (k > 0) lines.push([]);
      push(p);
    });
  };
  const re = /<[^>]*>|\{[^}]*\}|[^<{]+|[<{]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const tok = m[0];
    if (tok.length > 1 && tok[0] === '<' && tok.endsWith('>')) {
      const t = /^<\s*(\/)?\s*([a-z]+)/i.exec(tok);
      if (t) {
        const name = t[2].toLowerCase() as 'i' | 'b' | 'u';
        if (name === 'i' || name === 'b' || name === 'u') style[name] = !t[1];
      }
      // Every other tag (v, c, lang, ruby, font, script, img, timestamps…) goes; its text stays.
      continue;
    }
    if (tok.length > 1 && tok[0] === '{' && tok.endsWith('}')) {
      if (!tok.includes('\\')) {
        if (!ass) text(tok);
        continue;
      }
      // ASS override block: position and italics, bold and underline switches.
      const an = /\\an?(\d)/.exec(tok);
      if (an) {
        const n = Number(an[1]);
        if (/\\an/.test(tok)) {
          if (n >= 7) top = true;
          align = n % 3 === 1 ? 'left' : n % 3 === 0 ? 'right' : 'center';
        } else if (n >= 5 && n <= 11) top = true; // legacy \a: 5-7 and 9-11 are the top rows
      }
      for (const k of ['i', 'b', 'u'] as const) {
        const sw = new RegExp(String.raw`\\${k}(\d)`).exec(tok);
        if (sw) style[k] = sw[1] !== '0';
      }
      continue;
    }
    text(tok);
  }
  // Trim each line and drop empty ones.
  const clean = lines
    .map((l) => {
      const out = l.filter((s) => s.text);
      if (out.length) {
        out[0] = { ...out[0], text: out[0].text.replace(/^[ \t]+/, '') };
        const z = out.length - 1;
        out[z] = { ...out[z], text: out[z].text.replace(/[ \t]+$/, '') };
      }
      return out.filter((s) => s.text);
    })
    .filter((l) => l.length);
  return { lines: clean, top, align };
}

export const cueText = (c: Pick<Cue, 'lines'>) => c.lines.map((l) => l.map((s) => s.text).join('')).join('\n');

// ---------------------------------------------------------------- formats

interface Block {
  start: number;
  end: number;
  settings: string;
  text: string[];
}

/** SRT and VTT: timing lines and the text under them, ids and notes left out. */
function blocks(text: string, vtt: boolean): Block[] {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let cur: Block | null = null;
  let skip = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = TIMING.exec(line);
    if (t) {
      // An index or cue id just above a timing line belongs to it, not to the cue before.
      if (cur && cur.text.length && lines[i - 1]?.trim() && !TIMING.test(lines[i - 1])) cur.text.pop();
      cur = { start: secs(t[1], t[2], t[3], t[4]), end: secs(t[5], t[6], t[7], t[8]), settings: t[9] ?? '', text: [] };
      out.push(cur);
      skip = false;
      continue;
    }
    if (!line.trim()) {
      if (cur) cur = null;
      skip = false;
      continue;
    }
    if (vtt && !cur && /^(WEBVTT|NOTE|STYLE|REGION)(\s|$)/.test(line)) {
      skip = true;
      continue;
    }
    if (skip) continue;
    if (cur) cur.text.push(line);
  }
  return out;
}

function vttPlacement(settings: string): { top: boolean; align?: Cue['align'] } {
  let top = false;
  let align: Cue['align'];
  const line = /(?:^|\s)line:(-?[\d.]+)(%?)/.exec(settings);
  if (line) {
    const n = Number(line[1]);
    top = line[2] ? n < 50 : n >= 0 && n < 8;
  }
  const a = /(?:^|\s)align:(start|left|center|middle|end|right)/.exec(settings);
  if (a) align = a[1] === 'start' || a[1] === 'left' ? 'left' : a[1] === 'end' || a[1] === 'right' ? 'right' : 'center';
  return { top, align };
}

const ASS_TIME = /^(\d+):(\d{1,2}):(\d{1,2})[.:](\d{1,3})$/;
const assSecs = (s: string) => {
  const m = ASS_TIME.exec(s.trim());
  if (!m) return NaN;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(2, '0').slice(0, 2)) / 100;
};

interface AssLine {
  start: number;
  end: number;
  text: string;
}
function assLines(text: string): AssLine[] {
  const out: AssLine[] = [];
  let inEvents = false;
  let fields: string[] = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
  for (const raw of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (/^\[.*\]$/.test(line)) {
      inEvents = /^\[events\]$/i.test(line);
      continue;
    }
    if (!inEvents) continue;
    const f = /^format\s*:(.*)$/i.exec(line);
    if (f) {
      fields = f[1].split(',').map((x) => x.trim().toLowerCase());
      continue;
    }
    const d = /^dialogue\s*:(.*)$/i.exec(line);
    if (!d) continue;
    const vals = d[1].split(',');
    const ti = fields.indexOf('text');
    const head = vals.slice(0, ti).map((x) => x.trim());
    const body = vals.slice(ti).join(',');
    out.push({ start: assSecs(head[fields.indexOf('start')] ?? ''), end: assSecs(head[fields.indexOf('end')] ?? ''), text: body });
  }
  return out;
}

/** Parse subtitle text into cues, sorted by start. Throws NO_CUES when there are none. */
export function parseCues(text: string): Cue[] {
  const fmt = formatOf(text);
  const cues: Cue[] = [];
  const add = (start: number, end: number, raw: string, ass: boolean, place?: { top: boolean; align?: Cue['align'] }) => {
    if (!(end > start) || !Number.isFinite(start) || cues.length >= MAX_CUES) return;
    const p = parseInline(raw, ass);
    if (!p.lines.some((l) => l.length)) return;
    cues.push({ start, end, lines: p.lines, top: p.top || Boolean(place?.top), align: p.align ?? place?.align });
  };
  if (fmt === 'ass') for (const l of assLines(text)) add(l.start, l.end, l.text, true);
  else for (const b of blocks(text, fmt === 'vtt')) add(b.start, b.end, b.text.join('\n'), false, fmt === 'vtt' ? vttPlacement(b.settings) : undefined);
  if (!cues.length) throw new Error(NO_CUES);
  return cues.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------- publishing and shifting

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** 3725.5 → "01:02:05,500" (SRT) or "01:02:05.500" (VTT). */
export function stamp(t: number, sep: ',' | '.'): string {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`;
}

const escapeVtt = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** A cue's lines as WebVTT cue text: i, b and u kept, everything else escaped. */
export function vttCueText(c: Pick<Cue, 'lines'>): string {
  return c.lines
    .map((l) =>
      l
        .map((s) => {
          let t = escapeVtt(s.text);
          if (s.u) t = `<u>${t}</u>`;
          if (s.b) t = `<b>${t}</b>`;
          if (s.i) t = `<i>${t}</i>`;
          return t;
        })
        .join(''),
    )
    .join('\n');
}

/**
 * The text Q-Tube publishes. SRT and VTT keep their cue text and get regular timing lines (every
 * reader takes HH:MM:SS,mmm) and SRT indexes; ASS/SSA becomes VTT with italics and top
 * placement kept. `drop` leaves out cues by their index in parseCues' order (advert lines).
 */
export function toPublishText(text: string, hint?: SubFormat | null, opts: { drop?: Set<number> } = {}): { text: string; format: 'srt' | 'vtt' } {
  // The content decides; a .vtt file that lost its WEBVTT line is still VTT.
  const found = formatOf(text);
  const fmt: SubFormat = found === 'srt' && hint === 'vtt' ? 'vtt' : found;
  const drop = opts.drop ?? new Set<number>();
  if (fmt === 'ass') {
    const cues = parseCues(text);
    const body = cues
      .filter((_, k) => !drop.has(k))
      .map((c) => {
        const settings = c.top ? (c.align === 'center' || !c.align ? ' line:0 align:center' : ` line:0 align:${c.align === 'left' ? 'start' : 'end'}`) : '';
        return `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}${settings}\n${vttCueText(c)}`;
      });
    return { text: `WEBVTT\n\n${body.join('\n\n')}\n`, format: 'vtt' };
  }
  const list = blocks(text, fmt === 'vtt').filter((b) => b.end > b.start && b.text.some((l) => l.trim()));
  // Indexes follow parseCues' order (sorted by start).
  const order = list.map((b, k) => ({ b, k })).sort((x, y) => x.b.start - y.b.start || x.k - y.k);
  const kept = order.filter((_, k) => !drop.has(k)).map((x) => x.b);
  if (fmt === 'vtt') {
    const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    if (!drop.size) return { text: /^WEBVTT/.test(lines.trimStart()) ? lines.trimStart() : `WEBVTT\n\n${lines.trim()}\n`, format: 'vtt' };
    return { text: `WEBVTT\n\n${kept.map((b) => `${stamp(b.start, '.')} --> ${stamp(b.end, '.')}${b.settings}\n${b.text.join('\n')}`).join('\n\n')}\n`, format: 'vtt' };
  }
  return { text: kept.map((b, k) => `${k + 1}\n${stamp(b.start, ',')} --> ${stamp(b.end, ',')}\n${b.text.join('\n')}`).join('\n\n') + '\n', format: 'srt' };
}

/** Shift every time in the file by `seconds` (positive = later), clamped at 0. Nothing else changes. */
export function shiftText(text: string, seconds: number): string {
  const fmt = formatOf(text);
  const move = (t: number) => Math.max(0, t + seconds);
  if (fmt === 'ass') {
    return text.replace(/^(\s*Dialogue\s*:\s*[^,]*,)([^,]+),([^,]+),/gim, (all, head: string, a: string, b: string) => {
      const sa = assSecs(a);
      const sb = assSecs(b);
      if (!Number.isFinite(sa) || !Number.isFinite(sb)) return all;
      const f = (t: number) => {
        const cs = Math.round(move(t) * 100);
        return `${Math.floor(cs / 360000)}:${pad(Math.floor((cs % 360000) / 6000))}:${pad(Math.floor((cs % 6000) / 100))}.${pad(cs % 100)}`;
      };
      return `${head}${f(sa)},${f(sb)},`;
    });
  }
  const sep = fmt === 'srt' ? ',' : '.';
  const one = (h: string | undefined, m: string, s: string, ms: string) => stamp(move(secs(h, m, s, ms)), sep);
  let out = text.replace(new RegExp(String.raw`^(\s*)${TS}(\s*-->\s*)${TS}`, 'gm'), (_all, lead: string, h1, m1, s1, ms1, arrow: string, h2, m2, s2, ms2) => `${lead}${one(h1, m1, s1, ms1)}${arrow}${one(h2, m2, s2, ms2)}`);
  if (fmt === 'vtt') out = out.replace(new RegExp(String.raw`<${TS}>`, 'g'), (_all, h, m, s, ms) => `<${one(h, m, s, ms)}>`);
  return out;
}
