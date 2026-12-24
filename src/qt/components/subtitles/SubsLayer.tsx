// The player's subtitles, loaded on demand: which track shows, its cues on a hidden native text
// track (so the lines change exactly on time), the overlay, and the menu (popover or sheet).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isGo } from '../../lib/core';
import { useSession } from '../../lib/queries';
import { useRoute } from '../../lib/router';
import { useLayer } from '../../lib/store';
import { cachedMeta, fetchBody, fetchMeta, LOAD_FAIL, pool, readBody, rememberScript, type MetaEntry } from '../../lib/subtitles/body';
import { CUES } from '../../lib/subtitles/cueCache';
import { parseCues, vttCueText, type Cue } from '../../lib/subtitles/cues';
import { describeRows, groupTracks, needsMeta, viewerLanguages, type Track } from '../../lib/subtitles/describe';
import type { SubRow } from '../../lib/subtitles/find';
import { looksCC, scriptOf } from '../../lib/subtitles/hints';
import { baseOf, trackName } from '../../lib/subtitles/languages';
import { addRecentTag, bestMatch, forcedMatch, nextSize, setSubsPrefs, setVideoChoice, subsPrefs, useSubsPrefs, videoChoice, videoKey } from '../../lib/subtitles/prefs';
import { useLayerRoot } from '../ui';
import { SubsMenu, useCloseOnFullscreen } from './SubsMenu';
import { SubsOverlay, type OverlayHandle } from './SubsOverlay';
import { trackShort } from './TrackLabel';

export type SubsCommand = { n: number; kind: 'toggle' | 'bigger' | 'smaller' };

export interface SubsLayerProps {
  /** The VIDEO resource the subtitles belong to. */
  target: { name: string; identifier: string };
  /** The video's channel name. */
  channel: string;
  rows: SubRow[];
  video: HTMLVideoElement | null;
  /** Playback has started (rule 3 waits 3 s after it). */
  playing: boolean;
  menu: 'popover' | 'sheet' | null;
  /** Where the popover goes: the CC button's box in the controls row. */
  menuSlot: HTMLElement | null;
  menuMax?: number;
  onCloseMenu: () => void;
  /** "Add or change subtitles…" in the menu. */
  onManage: () => void;
  command: SubsCommand | null;
  onCommandDone: (n: number) => void;
  onFlash: (text: string) => void;
  /** Whether a track shows now (the button's underline). */
  onShowing: (on: boolean) => void;
}

// One hidden native track per video element, reused for every choice (tracks cannot be removed).
const TEXT_TRACKS = new WeakMap<HTMLVideoElement, TextTrack>();
// Level-1 requests under way (shared, so nobody asks twice), the ones that failed this session, and
// rows whose body script was checked: not again.
const metaBusy = new Map<string, Promise<MetaEntry | null>>();
const metaTried = new Set<string>();
const scriptTried = new Set<string>();

const idOf = (r: { name: string; identifier: string }) => `${r.name}/${r.identifier}`;

function clearTrack(tt: TextTrack): void {
  const list = tt.cues;
  if (!list) return;
  for (let i = list.length - 1; i >= 0; i--) tt.removeCue(list[i]);
}

const SCRIPT_NOTE: Record<string, string> = { Hans: 'Looks like Simplified Chinese', Hant: 'Looks like Traditional Chinese', Latn: 'Looks like Serbian in Latin letters', Cyrl: 'Looks like Serbian in Cyrillic letters' };

/** Resolve once playback has run for `ms`. */
function useAfterPlayback(playing: boolean) {
  const started = useRef(false);
  const waiters = useRef<(() => void)[]>([]);
  useEffect(() => {
    if (!playing || started.current) return;
    started.current = true;
    waiters.current.splice(0).forEach((f) => f());
  }, [playing]);
  return useCallback(
    (ms: number) =>
      new Promise<void>((resolve) => {
        const go = () => window.setTimeout(resolve, ms);
        if (started.current) go();
        else waiters.current.push(go);
      }),
    [],
  );
}

export default function SubsLayer(p: SubsLayerProps) {
  const session = useSession();
  const prefs = useSubsPrefs();
  const vkey = videoKey(p.target);
  const [meta, setMeta] = useState<Record<string, MetaEntry>>({});
  // Always the newest answers: set together with the state (putMeta), so a flow waiting for one sees it at once.
  const metaRef = useRef(meta);
  const [chosen, setChosen] = useState<{ id: string; forced: boolean } | null>(null);
  const chosenRef = useRef(chosen);
  const [cues, setCues] = useState<Cue[] | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const [offset, setOffset] = useState(() => videoChoice(vkey)?.offset ?? 0);
  const overlay = useRef<OverlayHandle>(null);
  const lastPicked = useRef<string | null>(null);
  const pickSeq = useRef(0);
  // The viewer chose something here (a track or Off): the choice on load keeps out of the way.
  const acted = useRef(false);
  const toggleSeq = useRef(0);
  const afterPlayback = useAfterPlayback(p.playing);
  const rowsRef = useRef(p.rows);
  useEffect(() => {
    rowsRef.current = p.rows;
    chosenRef.current = chosen;
  });

  const me = useMemo(() => session?.names ?? [], [session]);
  const describe = useCallback((rows: SubRow[], m: Record<string, MetaEntry>) => describeRows(rows, { channel: p.channel, me }, m), [p.channel, me]);
  const tracks = useMemo(() => describe(p.rows, meta), [describe, p.rows, meta]);
  const current = useCallback(() => describe(rowsRef.current, metaRef.current), [describe]);
  const viewer = useMemo(() => viewerLanguages(prefs.tag), [prefs.tag]);
  const groups = useMemo(() => groupTracks(tracks, { viewer, failed }), [tracks, viewer, failed]);
  const shown = chosen ? (tracks.find((t) => t.id === chosen.id) ?? null) : null;

  const putMeta = useCallback((id: string, e: MetaEntry) => {
    metaRef.current = { ...metaRef.current, [id]: e };
    setMeta(metaRef.current);
  }, []);

  /** Level 1 for these rows, 3 at a time; rows refine in place as answers come. */
  const refine = useCallback(
    async (rows: SubRow[], stop?: () => boolean) => {
      await pool(
        rows,
        3,
        async (r) => {
          const id = idOf(r);
          if (metaTried.has(id) || metaRef.current[id]?.meta || metaRef.current[id]?.gone) return;
          let ask = metaBusy.get(id);
          if (!ask) {
            ask = fetchMeta(r).finally(() => metaBusy.delete(id));
            metaBusy.set(id, ask);
          }
          const e = await ask;
          if (e) putMeta(id, e);
          else metaTried.add(id);
        },
        stop,
      );
    },
    [putMeta],
  );

  // ------------------------------------------------------------ picking

  const { onFlash, onCloseMenu } = p;
  const pick = useCallback(
    async (t: Track | null, how: { user: boolean; forced?: boolean; remembered?: boolean; flash?: boolean; close?: boolean }) => {
      const seq = ++pickSeq.current;
      if (how.user) {
        acted.current = true;
        toggleSeq.current++;
      }
      await Promise.resolve();
      if (!t) {
        setChosen(null);
        setCues(null);
        setLoadingId(null);
        if (how.user) {
          setSubsPrefs({ on: false });
          setVideoChoice(vkey, { id: 'off', offset });
        }
        if (how.flash) onFlash('Subtitles off');
        if (how.close) onCloseMenu();
        return;
      }
      setLoadingId(t.id);
      // Picked before its metadata was read: its real language and kind are what to remember.
      const named = how.user && needsMeta(t) ? refine(rowsRef.current.filter((r) => idOf(r) === t.id)) : null;
      const latest = () => current().find((x) => x.id === t.id) ?? t;
      let slow = 0;
      try {
        let c = CUES.get(t.id);
        if (!c) {
          // With the menu closed (the c key) nothing else shows that a slow node is being asked.
          if (how.flash) slow = window.setTimeout(() => seq === pickSeq.current && onFlash('Loading subtitles…'), 700);
          const raw = await fetchBody(t, { wait: true });
          if (raw == null) throw new Error(LOAD_FAIL);
          const body = readBody(raw);
          try {
            c = parseCues(body.text);
          } catch {
            setFailed((f) => new Set(f).add(t.id));
            throw new Error('Couldn’t read these subtitles.');
          }
          CUES.set(t.id, c);
          // What the body shows about the track, noted on its row for this session.
          const base = baseOf(t.tag);
          if ((base === 'zh' || base === 'sr') && t.tag === base) {
            const s = scriptOf(base, body.text);
            const row = rowsRef.current.find((r) => idOf(r) === t.id);
            if (s && row) {
              setNotes((n) => ({ ...n, [t.id]: SCRIPT_NOTE[s] }));
              void rememberScript(row, s);
              putMeta(t.id, { ...(metaRef.current[t.id] ?? { at: Date.now(), meta: null }), script: s });
            }
          } else if (t.kind !== 'sdh' && !t.auto && looksCC(c)) {
            setNotes((n) => ({ ...n, [t.id]: 'Looks like it is for deaf and hard of hearing' }));
          }
        }
        if (seq !== pickSeq.current) return;
        setChosen({ id: t.id, forced: Boolean(how.forced) });
        setCues(c);
        setNotes((n) => (n[t.id] === LOAD_FAIL ? { ...n, [t.id]: '' } : n));
        if (how.user) {
          lastPicked.current = t.id;
          setVideoChoice(vkey, { id: t.id, offset });
          const remember = () => {
            const x = latest();
            setSubsPrefs({ on: true, tag: x.tag ?? subsPrefs().tag, kind: x.kind, auto: Boolean(x.auto), publisher: x.name });
            if (x.tag) addRecentTag(x.tag);
          };
          remember();
          if (named) void named.then(() => seq === pickSeq.current && remember());
        }
        if (how.flash) onFlash(`Subtitles: ${trackShort(latest())}`);
        if (how.close) onCloseMenu();
      } catch (e) {
        if (seq !== pickSeq.current) return;
        const msg = e instanceof Error && e.message !== LOAD_FAIL && /read/.test(e.message) ? 'Couldn’t read' : LOAD_FAIL;
        setNotes((n) => ({ ...n, [t.id]: msg }));
        if (how.flash) onFlash(msg);
        // A remembered choice that fails falls back to Off, with the note on its row.
        if (how.remembered) {
          setChosen(null);
          setCues(null);
        }
      } finally {
        window.clearTimeout(slow);
        if (seq === pickSeq.current) setLoadingId(null);
      }
    },
    [vkey, offset, onFlash, onCloseMenu, putMeta, refine, current],
  );
  // The flows below run once per video and call the latest of these.
  const pickRef = useRef(pick);
  const refineRef = useRef(refine);
  const currentRef = useRef(current);
  useEffect(() => {
    pickRef.current = pick;
    refineRef.current = refine;
    currentRef.current = current;
  });

  // ------------------------------------------------------------ the choice on load (step 10)

  useEffect(() => {
    let alive = true;
    const stop = () => !alive || acted.current;
    const current = () => currentRef.current();
    const refine = (rows: SubRow[], until: () => boolean) => refineRef.current(rows, until);
    const pick: typeof pickRef.current = (t, how) => pickRef.current(t, how);
    void (async () => {
      const rows = rowsRef.current;
      // Earlier answers from this device first: no requests for them.
      const cached: Record<string, MetaEntry> = {};
      await Promise.all(
        rows.map(async (r) => {
          const e = await cachedMeta(r);
          if (e) cached[idOf(r)] = e;
        }),
      );
      if (!alive) return;
      metaRef.current = { ...cached, ...metaRef.current };
      setMeta(metaRef.current);
      if (stop()) return;
      const entry = videoChoice(vkey);
      if (entry && entry.id !== 'off') {
        const t = current().find((x) => x.id === entry.id);
        if (t) return pick(t, { user: false, remembered: true });
      }
      const pr = subsPrefs();
      let budget = 6;
      const unknown = () => rowsRef.current.filter((r) => {
        const t = current().find((x) => x.id === idOf(r));
        return t && t.level === 0 && t.unsure && !metaTried.has(t.id);
      });
      // A video set to Off stays off, forced tracks included.
      if (entry?.id === 'off') return;
      if (pr.on && pr.tag) {
        const base = baseOf(pr.tag);
        const now = current();
        const cand = rowsRef.current.filter((r) => {
          const t = now.find((x) => x.id === idOf(r));
          return t && needsMeta(t) && baseOf(t.tag) === base;
        });
        if (!now.some((t) => t.tag && baseOf(t.tag) === base)) cand.push(...unknown());
        const batch = Array.from(new Set(cand)).slice(0, budget);
        budget -= batch.length;
        await refine(batch, stop);
        if (stop()) return;
        const m = bestMatch(current(), pr);
        if (m) return pick(m, { user: false, remembered: true });
      }
      if (!pr.showForced) return;
      await afterPlayback(3000);
      if (stop() || chosenRef.current) return;
      const view = viewerLanguages(pr.tag);
      const now = current();
      const cand = rowsRef.current.filter((r) => {
        const t = now.find((x) => x.id === idOf(r));
        return t && needsMeta(t) && t.tag && view.includes(baseOf(t.tag) ?? '');
      });
      const batch = Array.from(new Set([...unknown(), ...cand])).slice(0, Math.max(0, budget));
      await refine(batch, stop);
      if (stop() || chosenRef.current) return;
      const f = forcedMatch(current(), view);
      if (f) await pick(f, { user: false, forced: true });
    })();
    return () => {
      alive = false;
    };
  }, [vkey, afterPlayback]);

  // ------------------------------------------------------------ opening the menu: names for every row

  useEffect(() => {
    if (!p.menu) return;
    let alive = true;
    void (async () => {
      const cap = isGo() ? 30 : 60;
      const now = current();
      const count = new Map<string, number>();
      now.forEach((t) => count.set(baseOf(t.tag) ?? '', (count.get(baseOf(t.tag) ?? '') ?? 0) + 1));
      const rank = (t: Track) => (t.unsure ? 0 : (count.get(baseOf(t.tag) ?? '') ?? 0) > 1 ? 1 : 2);
      const todo = now
        .filter((t) => t.level === 0 && !metaTried.has(t.id))
        .sort((a, b) => rank(a) - rank(b))
        .slice(0, cap)
        .map((t) => rowsRef.current.find((r) => idOf(r) === t.id))
        .filter((r): r is SubRow => Boolean(r));
      await refine(todo, () => !alive);
      if (!alive) return;
      // Bare zh / sr rows: the body says which script (at most two, only when the node has it).
      const bare = current()
        .filter((t) => t.level === 1 && (t.tag === 'zh' || t.tag === 'sr') && !scriptTried.has(t.id))
        .slice(0, 2);
      for (const t of bare) {
        if (!alive) return;
        scriptTried.add(t.id);
        const raw = await fetchBody(t, { wait: false });
        const row = rowsRef.current.find((r) => idOf(r) === t.id);
        if (!raw || !row) continue;
        const s = scriptOf(t.tag, readBody(raw).text);
        if (!s) continue;
        void rememberScript(row, s);
        putMeta(t.id, { ...(metaRef.current[t.id] ?? { at: Date.now(), meta: null }), script: s });
      }
    })();
    return () => {
      alive = false;
    };
  }, [p.menu, current, refine, putMeta]);

  // ------------------------------------------------------------ keys from the player

  const toggle = useCallback(async () => {
    const cur = chosenRef.current;
    if (cur && !cur.forced) return pick(null, { user: true, flash: true });
    acted.current = true;
    const seq = ++toggleSeq.current;
    const find = (id: string | null | undefined) => (id ? current().find((t) => t.id === id) : undefined);
    const entry = videoChoice(vkey);
    const pr = subsPrefs();
    const tag = pr.tag ?? viewerLanguages(null)[0] ?? null;
    let t = find(lastPicked.current) ?? find(entry && entry.id !== 'off' ? entry.id : null) ?? null;
    if (!t) {
      // Old titles do not say which track is forced or CC, and some nodes give no titles at all:
      // the likely rows' metadata first (a few small requests, not waited for longer than 5 s).
      const now = current();
      const same = now.filter((x) => x.tag && baseOf(x.tag) === baseOf(tag));
      const ids = new Set((same.length ? same.filter(needsMeta) : now.filter((x) => needsMeta(x) && x.unsure)).slice(0, 6).map((x) => x.id));
      if (ids.size) {
        const slow = window.setTimeout(() => seq === toggleSeq.current && onFlash('Loading subtitles…'), 700);
        await Promise.race([refine(rowsRef.current.filter((r) => ids.has(idOf(r)))), new Promise((r) => setTimeout(r, 5000))]);
        window.clearTimeout(slow);
        if (seq !== toggleSeq.current) return;
      }
      const all = current();
      const g = groupTracks(all, { viewer: viewerLanguages(tag) });
      const order = [...g.channel, ...g.community, ...g.folded].filter((x) => x.kind !== 'commentary');
      t = bestMatch(all, { ...pr, tag }) ?? order.find((x) => x.tag && x.kind !== 'forced') ?? order[0] ?? null;
    }
    if (!t) {
      onFlash('No subtitles for this video');
      return;
    }
    return pick(t, { user: true, flash: true });
  }, [current, pick, refine, vkey, onFlash]);

  // Each key press from the player is done once.
  const cmd = p.command;
  const onCommandDone = p.onCommandDone;
  const cmdDone = useRef(0);
  useEffect(() => {
    if (!cmd || cmdDone.current === cmd.n) return;
    cmdDone.current = cmd.n;
    onCommandDone(cmd.n);
    void Promise.resolve().then(() => {
      if (cmd.kind === 'toggle') return toggle();
      if (!chosenRef.current) return;
      const size = nextSize(subsPrefs().size, cmd.kind === 'bigger' ? 1 : -1);
      setSubsPrefs({ size });
      onFlash(`Subtitle size: ${size}`);
    });
  }, [cmd, toggle, onFlash, onCommandDone]);

  // ------------------------------------------------------------ timing: one hidden native track

  const video = p.video;
  useEffect(() => {
    const v = video;
    const lines = overlay.current;
    if (!v || !cues) {
      lines?.show([]);
      return;
    }
    const at = (c: Cue) => ({ start: Math.max(0, c.start + offset), end: Math.max(0, c.end + offset) });
    let tt = TEXT_TRACKS.get(v) ?? null;
    if (!tt && typeof v.addTextTrack === 'function' && typeof VTTCue === 'function') {
      tt = v.addTextTrack('subtitles', 'Subtitles', shown?.tag ?? '');
      TEXT_TRACKS.set(v, tt);
    }
    if (tt) {
      const track = tt;
      clearTrack(track);
      cues.forEach((c, i) => {
        const t = at(c);
        if (t.end <= t.start) return;
        const vc = new VTTCue(t.start, t.end, vttCueText(c));
        vc.id = String(i);
        track.addCue(vc);
      });
      // Picture in picture shows the native captions; the page shows its own lines.
      const mode = () => (track.mode = document.pictureInPictureElement === v ? 'showing' : 'hidden');
      mode();
      const onChange = () => {
        const act = track.activeCues;
        const list: Cue[] = [];
        for (let i = 0; i < (act?.length ?? 0); i++) {
          const c = cues[Number((act![i] as VTTCue).id)];
          if (c) list.push(c);
        }
        list.sort((a, b) => a.start - b.start);
        lines?.show(list);
      };
      track.addEventListener('cuechange', onChange);
      v.addEventListener('enterpictureinpicture', mode);
      v.addEventListener('leavepictureinpicture', mode);
      onChange();
      return () => {
        track.removeEventListener('cuechange', onChange);
        v.removeEventListener('enterpictureinpicture', mode);
        v.removeEventListener('leavepictureinpicture', mode);
        clearTrack(track);
        lines?.show([]);
      };
    }
    // No native text tracks here: follow the frames (or the time updates) with a binary search.
    const starts = cues.map((c) => at(c).start);
    let last = '';
    const update = () => {
      const now = v.currentTime;
      let lo = 0;
      let hi = starts.length - 1;
      let k = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid] <= now) {
          k = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      const list: Cue[] = [];
      for (let i = k; i >= 0 && i > k - 8; i--) if (at(cues[i]).end > now) list.unshift(cues[i]);
      const sig = list.map((c) => cues.indexOf(c)).join(',');
      if (sig !== last) {
        last = sig;
        lines?.show(list);
      }
    };
    const rvfc = (v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number; cancelVideoFrameCallback?: (h: number) => void }).requestVideoFrameCallback;
    let handle = 0;
    let on = true;
    if (typeof rvfc === 'function') {
      const loop = () => {
        if (!on) return;
        update();
        handle = rvfc.call(v, loop);
      };
      handle = rvfc.call(v, loop);
    }
    v.addEventListener('timeupdate', update);
    v.addEventListener('seeked', update);
    update();
    return () => {
      on = false;
      (v as HTMLVideoElement & { cancelVideoFrameCallback?: (h: number) => void }).cancelVideoFrameCallback?.(handle);
      v.removeEventListener('timeupdate', update);
      v.removeEventListener('seeked', update);
      lines?.show([]);
    };
  }, [video, cues, offset, shown?.tag]);

  const showing = Boolean(chosen && cues);
  const onShowing = p.onShowing;
  useEffect(() => onShowing(showing), [showing, onShowing]);
  // The next video may have no subtitles (and no layer): the button must not stay marked on.
  useEffect(() => () => onShowing(false), [onShowing]);

  // ------------------------------------------------------------ the menu

  const close = p.onCloseMenu;
  // Escape closes either form (a page inside the menu goes back first: the menu handles that key).
  useLayer(Boolean(p.menu), close);
  useCloseOnFullscreen(Boolean(p.menu), close);
  const { nav } = useRoute();
  const navAt = useRef(nav);
  useEffect(() => {
    if (navAt.current !== nav && p.menu) close();
    navAt.current = nav;
  }, [nav, p.menu, close]);
  const root = useLayerRoot();

  const setOffsetSaved = (s: number) => {
    setOffset(s);
    const id = chosenRef.current && !chosenRef.current.forced ? chosenRef.current.id : (videoChoice(vkey)?.id ?? null);
    if (id) setVideoChoice(vkey, { id, offset: s });
  };

  const menu = p.menu && (
    <SubsMenu
      channel={p.channel}
      groups={groups}
      currentId={showing ? (chosen?.id ?? null) : null}
      loadingId={loadingId}
      notes={notes}
      failed={failed}
      onPick={(t) => void pick(t, { user: true, close: true })}
      offset={offset}
      onOffset={setOffsetSaved}
      prefs={prefs}
      onPrefs={setSubsPrefs}
      onClose={close}
      onManage={() => {
        close();
        p.onManage();
      }}
      maxHeight={p.menu === 'popover' ? p.menuMax : undefined}
    />
  );

  const name = shown ? trackName(shown.tag) : null;
  return (
    <>
      <SubsOverlay ref={overlay} lang={shown?.tag ?? undefined} dir={name?.dir ?? 'ltr'} size={prefs.size} bg={prefs.bg} color={prefs.color} hidden={p.menu === 'popover'} />
      {p.menu === 'popover' &&
        p.menuSlot &&
        createPortal(
          <div className="qp-subs-menu" onClick={(e) => e.stopPropagation()}>
            {menu}
          </div>,
          p.menuSlot,
        )}
      {p.menu === 'sheet' &&
        createPortal(
          <>
            <div className="qp-subs-backdrop" onClick={close} />
            <div className="qp-subs-sheet" role="dialog" aria-label="Subtitles">
              {menu}
            </div>
          </>,
          root,
        )}
    </>
  );
}
