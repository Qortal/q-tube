// A video's transcript, made from one of its subtitle tracks (Watch → Show transcript). Loaded the
// first time it opens. The track's body comes from the node only (a track the player read already
// is not read again). The line playing is marked and kept in view while the panel is open, a click
// on a line plays from there, and its own search field finds words (the host frame has no find bar).
import clsx from 'clsx';
import { Loader2, LocateFixed, RotateCw, ScrollText, Search, X } from 'lucide-react';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { duration } from '../lib/format';
import { hostEl } from '../lib/playerHost';
import { useSession } from '../lib/queries';
import { cachedMeta, fetchBody, fetchMeta, LOAD_FAIL, pool, readBody, type MetaEntry } from '../lib/subtitles/body';
import { CUES } from '../lib/subtitles/cueCache';
import { parseCues } from '../lib/subtitles/cues';
import { describeRow, groupTracks, viewerLanguages, type Track } from '../lib/subtitles/describe';
import type { SubRow } from '../lib/subtitles/find';
import { bestMatch, subsPrefs, useTrackOffset, videoChoice, videoKey } from '../lib/subtitles/prefs';
import { lineAt, matchingLines, matchRanges, searchIndex, shiftedLines, transcriptLines, type Line } from '../lib/subtitles/transcript';
import { trackShort } from './subtitles/TrackLabel';
import { IconButton } from './ui';
import '../styles/transcript.css';

export interface TranscriptProps {
  /** The VIDEO resource the subtitles belong to. */
  target: { name: string; identifier: string };
  /** The video's channel name. */
  channel: string;
  rows: SubRow[];
  /** Plays the video from this second. */
  seek: (seconds: number) => void;
  onClose: () => void;
  /** The height the whole panel may take (under the player, both on screen): its list scrolls in what is left. */
  room?: number | null;
  /** Brings the panel into view when it opens; false (or none): it scrolls itself into view when out of it. */
  reveal?: () => boolean;
}

const idOf = (r: { name: string; identifier: string }) => `${r.name}/${r.identifier}`;
const clock = (s: number) => duration(Math.floor(s)) || '0:00';
/** Less motion asked for (Settings or the device): the list jumps instead of gliding. */
const reduced = () => document.documentElement.dataset.motion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Rows whose language is not sure from the search alone: this many are asked about, three at a time. */
const ASK_META = 6;

/** The text with the search's matches marked. */
function Marked({ text, query }: { text: string; query: string }) {
  const ranges = query ? matchRanges(text, query) : [];
  if (!ranges.length) return text;
  const out: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([a, b], i) => {
    if (a > at) out.push(text.slice(at, a));
    out.push(<mark key={i}>{text.slice(a, b)}</mark>);
    at = b;
  });
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const Row = memo(function Row({ line, index, current, query, onPick }: { line: Line; index: number; current: boolean; query: string; onPick: (i: number) => void }) {
  return (
    <button type="button" className={clsx('tr-line', current && 'now')} data-i={index} aria-current={current || undefined} onClick={() => onPick(index)}>
      <span className="tr-time">{clock(line.start)}</span>
      <span className="tr-text">
        <Marked text={line.text} query={query} />
      </span>
    </button>
  );
});

export default function Transcript({ target, channel, rows, seek, onClose, room, reveal }: TranscriptProps) {
  const session = useSession();
  const me = useMemo(() => session?.names ?? [], [session]);
  // What the node says about each row beyond the search: the device's cache first, then a few small
  // requests for rows whose language is not sure yet.
  const [meta, setMeta] = useState<Record<string, MetaEntry> | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const found: Record<string, MetaEntry> = {};
      await Promise.all(
        rows.map(async (r) => {
          const e = await cachedMeta(r).catch(() => null);
          if (e) found[idOf(r)] = e;
        }),
      );
      if (!alive) return;
      setMeta({ ...found });
      const unsure = rows.filter((r) => !found[idOf(r)] && describeRow(r, { channel }).unsure).slice(0, ASK_META);
      await pool(
        unsure,
        3,
        async (r) => {
          const e = await fetchMeta(r);
          if (e && alive) setMeta((m) => ({ ...m, [idOf(r)]: e }));
        },
        () => !alive,
      );
    })();
    return () => {
      alive = false;
    };
  }, [rows, channel]);

  const tracks = useMemo<Track[]>(
    () =>
      meta == null
        ? []
        : rows.flatMap((r) => {
            const e = meta[idOf(r)];
            return e?.gone ? [] : [describeRow(r, { channel, me }, e?.meta ?? undefined)];
          }),
    [rows, meta, channel, me],
  );
  const order = useMemo(() => {
    const g = groupTracks(tracks, { viewer: viewerLanguages(subsPrefs().tag) });
    return [...g.channel, ...g.community, ...g.folded];
  }, [tracks]);

  // The track: the one picked here, else the one this video was set to in the player, else the
  // one that fits the viewer's language, else the first in the menu's order. Chosen once the
  // device's cache has answered, and kept (later answers only name the tracks better).
  const [picked, setPicked] = useState<Track | null>(null);
  if (picked == null && meta != null && order.length) {
    const vc = videoChoice(videoKey(target));
    setPicked((vc && vc.id !== 'off' ? order.find((x) => x.id === vc.id) : undefined) ?? bestMatch(tracks, subsPrefs()) ?? order.find((x) => x.kind !== 'forced' && x.kind !== 'commentary') ?? order[0]);
  }

  // ------------------------------------------------------------ the lines

  // What the track gave, for one track and try: older answers are not shown.
  const [loaded, setLoaded] = useState<{ key: string; lines?: Line[]; failed?: string } | null>(null);
  const [tries, setTries] = useState(0);
  const key = picked ? `${picked.id}#${tries}` : null;
  useEffect(() => {
    if (!picked || !key) return;
    const ctrl = new AbortController();
    void (async () => {
      try {
        let cues = CUES.get(picked.id);
        if (!cues) {
          const raw = await fetchBody(picked, { wait: true, signal: ctrl.signal });
          if (ctrl.signal.aborted) return;
          if (raw == null) throw new Error(LOAD_FAIL);
          try {
            cues = parseCues(readBody(raw).text);
          } catch {
            throw new Error('Couldn’t read these subtitles.');
          }
          CUES.set(picked.id, cues);
        }
        if (!ctrl.signal.aborted) setLoaded({ key, lines: transcriptLines(cues) });
      } catch (e) {
        if (!ctrl.signal.aborted) setLoaded({ key, failed: e instanceof Error && e.message ? e.message : LOAD_FAIL });
      }
    })();
    return () => ctrl.abort();
  }, [picked, key]);
  const read = loaded?.key === key ? (loaded.lines ?? null) : null;
  // Moved with Timing in the player's subtitle menu: the lines go along.
  const offset = useTrackOffset(videoKey(target), picked?.id);
  const lines = useMemo(() => read && shiftedLines(read, offset), [read, offset]);
  const failed = loaded?.key === key ? (loaded.failed ?? null) : null;

  // ------------------------------------------------------------ the line playing

  const [current, setCurrent] = useState(-1);
  useEffect(() => {
    if (!lines) return;
    // Media events reach the player's host in the capture phase; only the index is kept, so the
    // list draws again only when the line changes (a few times a minute).
    const update = (e?: Event) => {
      const v = e?.target instanceof HTMLVideoElement ? e.target : hostEl.querySelector('video');
      if (v) setCurrent(lineAt(lines, v.currentTime));
    };
    update();
    hostEl.addEventListener('timeupdate', update, true);
    hostEl.addEventListener('seeked', update, true);
    return () => {
      hostEl.removeEventListener('timeupdate', update, true);
      hostEl.removeEventListener('seeked', update, true);
    };
  }, [lines]);

  // ------------------------------------------------------------ search

  const [query, setQuery] = useState('');
  // The list follows the field when there is time for it: a long transcript (a film's) does not hold up typing or the player.
  const found = useDeferredValue(query);
  const index = useMemo(() => (lines ? searchIndex(lines) : []), [lines]);
  const shown = useMemo(() => matchingLines(index, found), [index, found]);
  const searching = found.trim() !== '';
  // Enter goes from match to match (Shift+Enter back), playing from each.
  const [cursor, setCursor] = useState(-1);

  // ------------------------------------------------------------ keeping the line in view

  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // Opened from the description, it may sit out of view (beside the player or under it, higher up): it comes into view.
  const revealed = useRef(reveal);
  useEffect(() => {
    if (revealed.current?.()) return;
    const r = panel.current?.getBoundingClientRect();
    if (r && (r.top < 56 || r.top > innerHeight - 120)) panel.current?.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'instant' : 'smooth' });
  }, []);
  // The viewer scrolled the list themself: it stays where they put it until they go back.
  const [follow, setFollow] = useState(true);
  const scrollTo = useCallback((i: number, smooth: boolean) => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>(`.tr-line[data-i="${i}"]`);
    if (!box || !row) return;
    const top = row.offsetTop; // (the list is the rows' offset parent)
    if (top >= box.scrollTop && top + row.offsetHeight <= box.scrollTop + box.clientHeight) return;
    box.scrollTo({ top: Math.max(0, top - box.clientHeight / 3), behavior: smooth && !reduced() ? 'smooth' : 'instant' });
  }, []);
  useEffect(() => {
    if (follow && !searching && current >= 0) scrollTo(current, true);
  }, [current, follow, searching, scrollTo]);
  const pick = useCallback(
    (i: number) => {
      const l = lines?.[i];
      if (!l) return;
      seek(l.start);
      setCurrent(i);
      setFollow(true);
    },
    [seek, lines],
  );
  const stopFollowing = () => setFollow(false);

  const onFieldKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || !shown.length || !searching) return;
    e.preventDefault();
    const next = cursor < 0 ? (e.shiftKey ? shown.length - 1 : Math.max(0, shown.findIndex((i) => i >= current))) : (cursor + (e.shiftKey ? -1 : 1) + shown.length) % shown.length;
    setCursor(next);
    pick(shown[next]);
    scrollTo(shown[next], false);
  };
  // Ctrl+F (Cmd+F) inside the panel goes to its own search: the host frame has no find bar.
  const onPanelKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      field.current?.focus();
      field.current?.select();
    }
  };

  const count = !lines ? '' : searching ? (shown.length ? (cursor >= 0 ? `${cursor + 1} of ${shown.length}` : `${shown.length} ${shown.length === 1 ? 'line' : 'lines'}`) : 'Nothing found') : '';

  return (
    <section ref={panel} className={clsx('transcript', room != null && 'fit')} style={room != null ? ({ '--tr-room': `${room}px` } as React.CSSProperties) : undefined} aria-label="Transcript" onKeyDown={onPanelKey}>
      <header className="tr-head">
        <ScrollText aria-hidden="true" />
        <h3 className="grow">Transcript</h3>
        <IconButton label="Close the transcript" size="sm" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      {order.length > 1 && (
        <select className="input tr-track" value={picked?.id ?? ''} onChange={(e) => setPicked(order.find((t) => t.id === e.target.value) ?? picked)} aria-label="Subtitles the transcript is made from">
          {order.map((t) => (
            <option key={t.id} value={t.id}>
              {trackShort(t)}
              {t.fromChannel ? '' : ` · by ${t.name}`}
            </option>
          ))}
        </select>
      )}
      <label className="tr-search">
        <Search aria-hidden="true" />
        <input ref={field} type="search" className="input" placeholder="Search the transcript" value={query} onChange={(e) => {
            setQuery(e.target.value);
            setCursor(-1);
          }} onKeyDown={onFieldKey} aria-label="Search the transcript" enterKeyHint="search" spellCheck={false} disabled={!lines} />
        {count && (
          <span className="tr-count" role="status">
            {count}
          </span>
        )}
      </label>
      <div className="tr-list" ref={list} onWheel={stopFollowing} onTouchMove={stopFollowing} onKeyDown={(e) => /^(Arrow|Page|Home|End)/.test(e.key) && stopFollowing()}>
        {meta != null && !order.length ? (
          <div className="tr-note">These subtitles are gone from the network.</div>
        ) : failed ? (
          <div className="tr-note">
            {failed}
            <button type="button" className="btn btn-sm" onClick={() => setTries((n) => n + 1)}>
              <RotateCw /> Try again
            </button>
          </div>
        ) : !lines ? (
          <div className="tr-note">
            <Loader2 className="spin" /> Loading the transcript…
          </div>
        ) : (
          shown.map((i) => <Row key={i} line={lines[i]} index={i} current={i === current} query={searching ? found : ''} onPick={pick} />)
        )}
        {lines && searching && !shown.length && <div className="tr-note">No line has “{found.trim()}”.</div>}
      </div>
      {lines && !follow && !searching && current >= 0 && (
        <button
          type="button"
          className="tr-follow"
          onClick={() => {
            setFollow(true);
            scrollTo(current, true);
          }}
        >
          <LocateFixed /> Back to the line playing
        </button>
      )}
    </section>
  );
}
