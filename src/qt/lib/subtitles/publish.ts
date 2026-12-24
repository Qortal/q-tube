// Publishing subtitle tracks: the QDN resource of a track (contents that classic Q-Tube and
// Subscreen read too, with extra keys they ignore), its empty replacement, and sending them.
// Based on Subscreen src/utils/qTubeSubtitleResources.ts @ ee4455e; changed: language with region
// and script, type, label and line count, regular timing lines, one request for several tracks.
import { query, getJson, toBase64, type SearchRow } from '../core';
import { alreadyOnQdn, DOCUMENT_BUDGET, publishResources, resourceKey, type FileTombstone, type PublishResource } from '../publishVideo';
import { parseCues, toPublishText, type SubFormat } from './cues';
import { buildDescription, cleanLabel, qdnTitle, type AutoKind, type Track } from './describe';
import type { SubDraft } from './drafts';
import { subtitlePrefix, type SubKind } from './find';
import { advertLines } from './hints';
import { baseOf, storageTag } from './languages';

export interface TrackFields {
  tag: string;
  kind: SubKind;
  auto?: AutoKind;
  from?: string;
  label?: string;
}

/** A file name QDN and every system take, with the ending of what is inside. */
export function cleanName(source: string, format: 'srt' | 'vtt'): string {
  const base = source
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.(srt|vtt|ass|ssa)$/i, '');
  return `${base.slice(0, 96).trim() || 'subtitles'}.${format}`;
}

/** The resource of one track. `drop`: lines to leave out, by their index. */
export function trackResource(
  t: TrackFields & { name: string; identifier: string; video?: { name: string; identifier: string }; text: string; format?: SubFormat | null; source: string; drop?: Set<number> }
): PublishResource {
  const out = toPublishText(t.text, t.format, { drop: t.drop });
  const cues = parseCues(out.text);
  const end = cues.reduce((m, c) => Math.max(m, c.end), 0);
  const tag = storageTag(t.tag);
  const label = cleanLabel(t.label) || undefined;
  const from = t.auto === 'translated' && t.from ? storageTag(t.from) : undefined;
  const filename = cleanName(t.source, out.format);
  // The first four keys are what classic Q-Tube and Subscreen read.
  const body = {
    subtitleData: toBase64(out.text),
    language: tag,
    filename,
    type: out.format === 'srt' ? 'application/x-subrip' : 'text/vtt',
    version: 2,
    kind: t.kind,
    cues: cues.length,
    end: Math.round(end * 10) / 10,
    ...(label ? { label } : {}),
    ...(t.auto ? { auto: t.auto } : {}),
    ...(from ? { from } : {}),
  };
  return {
    action: 'PUBLISH_QDN_RESOURCE',
    name: t.name,
    service: 'FILE',
    identifier: t.identifier,
    title: qdnTitle({ tag, kind: t.kind, auto: t.auto, label }),
    description: buildDescription({ tag, kind: t.kind, auto: t.auto, from, cues: body.cues, end: body.end, video: t.video, label }),
    tag1: 'qtube_srt_',
    filename,
    data64: toBase64(JSON.stringify(body)),
  };
}

/** The resource of a picked file for `video`, the VIDEO it belongs to. `replace`: an existing track's identifier. */
export async function subtitleResource(d: SubDraft, to: { name: string; video: { name: string; identifier: string }; replace?: string }): Promise<PublishResource> {
  if (!d.tag) throw new Error(`Choose the language of ${d.sourceName}.`);
  return trackResource({
    name: to.name,
    identifier: to.replace ?? `${await subtitlePrefix(to.video)}${d.rand}-v1`,
    video: to.video,
    text: d.text,
    format: d.format,
    source: d.sourceName,
    tag: d.tag,
    kind: d.kind,
    auto: d.auto,
    from: d.from,
    label: d.label,
    drop: d.removeAds ? new Set(advertLines(d.cues)) : undefined,
  });
}

/** Whether it is over what one request to a public node may hold. */
export const tooLargeForPublicNode = (r: PublishResource) => (r.data64?.length ?? 0) > DOCUMENT_BUDGET;

/** The empty replacement that deletes a track. No title: classic lists every row that has one. */
export const tombstone = (t: Pick<Track, 'name' | 'identifier'>): FileTombstone => ({
  action: 'PUBLISH_QDN_RESOURCE',
  name: t.name,
  service: 'FILE',
  identifier: t.identifier,
  data64: 'RA==',
});

const rank = (d: Pick<SubDraft, 'kind' | 'auto'>) => (d.auto ? 2 : d.kind === 'commentary' ? 0 : d.kind === 'forced' ? 1 : d.kind === 'sdh' ? 3 : 4);
/** Per language the normal track last: older apps switch on the newest track of a language. */
export const inSendOrder = <T extends Pick<SubDraft, 'kind' | 'auto' | 'tag'>>(list: readonly T[]): T[] =>
  [...list].sort((a, b) => (baseOf(a.tag) ?? '').localeCompare(baseOf(b.tag) ?? '') || rank(a) - rank(b));

// ---------------------------------------------------------------- sending

const PER_REQUEST = 20;
type Sendable = PublishResource | FileTombstone;

/** What QDN lists of a resource now, as a mark that changes with every publish. */
async function versionOf(r: Sendable): Promise<string | null> {
  const rows = await getJson<(SearchRow & { latestSignature?: string })[]>(
    '/arbitrary/resources/search' + query({ mode: 'ALL', service: r.service, name: r.name, identifier: r.identifier, exactmatchnames: true, limit: 20 }),
    20_000
  ).catch(() => null);
  const hit = Array.isArray(rows) ? rows.find((x) => x.identifier === r.identifier && x.name.toLowerCase() === r.name.toLowerCase()) : null;
  return hit ? `${hit.latestSignature ?? ''}/${hit.updated ?? hit.created}/${hit.size}` : null;
}

export interface SendResult {
  /** resourceKeys that went through. */
  landed: Set<string>;
  cancelled: boolean;
  /** Why the rest did not (none when everything landed or it was declined). */
  error: string | null;
}

/** Publishes tracks: at most 20 per request, each confirmed once. `onStep` hears what it waits for. */
export async function sendTracks(
  resources: Sendable[],
  o: { publicKey?: string | null; replaces?: boolean; signal?: AbortSignal; onStep?: (text: 'room' | 'confirm' | 'check') => void }
): Promise<SendResult> {
  const landed = new Set<string>();
  const { waitForRoom } = await import('../subscreen/utils/publishBatches');
  const flag = {
    get cancelled() {
      return Boolean(o.signal?.aborted);
    },
  };
  for (let i = 0; i < resources.length; i += PER_REQUEST) {
    const batch = resources.slice(i, i + PER_REQUEST);
    if (o.publicKey && !(await waitForRoom(o.publicKey, batch.length, { signal: flag, onWait: () => o.onStep?.('room') })))
      return { landed, cancelled: flag.cancelled, error: flag.cancelled ? null : 'The network is busy confirming earlier transactions. Try again in a few minutes.' };
    if (flag.cancelled) return { landed, cancelled: true, error: null };
    const before = o.replaces ? await Promise.all(batch.map(versionOf)) : null;
    o.onStep?.('confirm');
    const out = await publishResources(batch, () => undefined);
    const keys = batch.map(resourceKey);
    if (out.ok) {
      keys.forEach((k) => landed.add(k));
      continue;
    }
    if (out.cancelled) return { landed, cancelled: true, error: null };
    if (Object.keys(out.failed).length) {
      keys.filter((k) => !out.failed[k]).forEach((k) => landed.add(k));
      return { landed, cancelled: false, error: Object.values(out.failed)[0] };
    }
    // No answer in time: what QDN lists by now went through.
    if (out.timedOut) {
      o.onStep?.('check');
      if (before) {
        const now = await Promise.all(batch.map(versionOf));
        keys.forEach((k, n) => now[n] && now[n] !== before[n] && landed.add(k));
      } else (await alreadyOnQdn(batch as PublishResource[])).found.forEach((k) => landed.add(k));
      if (keys.every((k) => landed.has(k))) continue;
    }
    return { landed, cancelled: false, error: out.message };
  }
  return { landed, cancelled: false, error: null };
}
