// Subscriptions to and from a file: Q-Tube's own export, the classic Q-Tube list,
// a YouTube (Google Takeout) subscriptions.csv, or plain names one per line.

import { enc, getJson, hasQortal, limiter, qr } from './core';

export interface SubsFile {
  app: 'Q-Tube';
  type: 'subscriptions';
  version: 1;
  exported: string;
  subscriptions: { name: string }[];
}

export function exportText(names: string[]): string {
  const doc: SubsFile = {
    app: 'Q-Tube',
    type: 'subscriptions',
    version: 1,
    exported: new Date().toISOString(),
    subscriptions: [...names].sort((a, b) => a.localeCompare(b)).map((name) => ({ name })),
  };
  return JSON.stringify(doc, null, 2);
}

/** Save text as a file: Hub / GO ask where; a plain browser downloads it. */
export async function saveTextFile(filename: string, text: string, mimeType = 'application/json'): Promise<void> {
  const blob = new Blob([text], { type: mimeType });
  if (hasQortal()) {
    await qr({ action: 'SAVE_FILE', blob, filename, mimeType });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** The channel names in a file, as written (not yet checked). */
export function parseNames(text: string): string[] {
  const t = text.replace(/^\uFEFF/, '').trim();
  if (!t) return [];
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      const j = JSON.parse(t) as unknown;
      const list: unknown[] = Array.isArray(j) ? j : Array.isArray((j as { subscriptions?: unknown[] })?.subscriptions) ? (j as { subscriptions: unknown[] }).subscriptions : [];
      return clean(
        list.map((x) => {
          if (typeof x === 'string') return x;
          const o = x as { name?: unknown; subscriberName?: unknown } | null;
          return typeof o?.subscriberName === 'string' ? o.subscriberName : typeof o?.name === 'string' ? o.name : '';
        }),
      );
    } catch {
      return [];
    }
  }
  const lines = t.split(/\r?\n/).filter((l) => l.trim());
  // YouTube Takeout: "Channel Id,Channel Url,Channel Title"
  if (/^channel id\s*,\s*channel url\s*,\s*channel title/i.test(lines[0] ?? '')) {
    return clean(lines.slice(1).map((l) => csvCells(l)[2] ?? ''));
  }
  return clean(lines.flatMap((l) => (l.includes(',') && !l.includes(' ') ? l.split(',') : [l])));
}

function csvCells(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

function clean(names: string[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of names) {
    const n = raw.replace(/^@/, '').trim();
    if (n && n.length <= 40 && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
  }
  return [...seen.values()];
}

/** Which of these are registered Qortal names (with the registered spelling). */
export async function checkNames(names: string[], onProgress?: (done: number) => void): Promise<{ found: string[]; missing: string[] }> {
  const limit = limiter(6);
  let done = 0;
  const results = await Promise.all(
    names.map((n) =>
      limit(async () => {
        const r = await getJson<{ name?: string }>(`/names/${enc(n)}`).catch(() => null);
        onProgress?.(++done);
        return { n, real: r?.name || null };
      }),
    ),
  );
  return { found: results.filter((r) => r.real).map((r) => r.real!), missing: results.filter((r) => !r.real).map((r) => r.n) };
}
