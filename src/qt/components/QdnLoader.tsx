import { Film, RadioTower } from 'lucide-react';
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useSettings, type UiTheme } from '../lib/store';

/**
 * What the player shows while a video is fetched from QDN, drawn in the
 * current look's own style (styles/loading.css). Driven by the node's status
 * line and progress; the piece counts in the status line become the cells
 * that fill in.
 */
export interface QdnLoaderProps {
  /** The node's status, e.g. "Fetching from the Qortal network · 126/461 pieces". */
  status?: ReactNode;
  /** Download progress 0…1. */
  progress?: number | null;
}

type Phase = 'connect' | 'fetch' | 'build' | 'missing';

interface Reading {
  phase: Phase;
  /** The status without the piece count. */
  headline: ReactNode;
  have: number | null;
  total: number | null;
  /** 0…1 */
  frac: number;
  /** False while there is nothing to count yet (an open-ended wait). */
  known: boolean;
}

const PIECES = /(\d+)\s*\/\s*(\d+)\s*pieces?/i;

function read(status: ReactNode, progress?: number | null): Reading {
  const text = typeof status === 'string' ? status : '';
  const m = PIECES.exec(text);
  const have = m ? Number(m[1]) : null;
  const total = m && Number(m[2]) > 0 ? Number(m[2]) : null;
  const headline = m
    ? text.slice(0, m.index).replace(/[\s·•|,–—-]+$/, '') || text
    : status;
  const phase: Phase = /contact/i.test(text)
    ? 'connect'
    : /prepar|build/i.test(text)
      ? 'build'
      : /missing/i.test(text)
        ? 'missing'
        : 'fetch';
  const p = typeof progress === 'number' && progress > 0 ? progress : null;
  let frac = total != null && have != null ? have / total : (p ?? 0);
  // Every piece is in; the node is putting the file together.
  if (phase === 'build') frac = 1;
  frac = Math.min(1, Math.max(0, frac));
  const known =
    phase === 'build' || (phase !== 'connect' && (total != null || p != null));
  return { phase, headline, have, total, frac, known };
}

/** How many cells each look draws and in which order they fill. */
const LAYOUT: Record<
  UiTheme,
  { min: number; max: number; order: 'line' | 'scatter' }
> = {
  lite: { min: 1, max: 96, order: 'scatter' }, // a grid of red squares
  hub30: { min: 144, max: 144, order: 'scatter' }, // 16 × 9 tiles over the frame
  hub20: { min: 1, max: 32, order: 'line' }, // two rows of dots
  black: { min: 12, max: 60, order: 'line' }, // ticks round a dial
  white: { min: 1, max: 96, order: 'scatter' }, // a grid of squares
};

/** A fixed shuffle: rank[i] is when cell i fills. The same count gives the same order. */
function scatter(n: number): number[] {
  let seed = (n * 2654435761) >>> 0;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const rank = new Array<number>(n);
  order.forEach((cell, k) => (rank[cell] = k));
  return rank;
}

const fmtCount = (x: number) => x.toLocaleString();

/** At most this many cells animate in at a time. */
const ANIMATED = 24;

export function QdnLoader({ status, progress }: QdnLoaderProps) {
  const ui = useSettings((s) => s.ui);
  const look: UiTheme = ui in LAYOUT ? ui : 'lite';
  const lay = LAYOUT[look];
  const r = read(status, progress);

  const n =
    r.total != null ? Math.min(lay.max, Math.max(lay.min, r.total)) : lay.max;
  const lit = !r.known ? 0 : r.frac >= 1 ? n : Math.floor(r.frac * n);
  const rank = useMemo(
    () => (lay.order === 'scatter' ? scatter(n) : null),
    [lay.order, n]
  );

  // Cells that came in since the last update arrive one after another over
  // about a second instead of all at once. Only the newest few animate, so a
  // big jump (or opening a half-loaded video) stays cheap: the rest just show.
  const [batch, setBatch] = useState({ from: 0, to: 0 });
  if (batch.to !== lit) setBatch({ from: Math.min(batch.to, lit), to: lit });
  const from = Math.max(batch.from, lit - ANIMATED);
  const span = batch.to - from;
  const spread = Math.min(1100, span * 45);

  const cells = Array.from({ length: n }, (_, i) => {
    const k = rank ? rank[i] : i;
    const on = k < lit;
    const style: Record<string, string> = {};
    if (look === 'black') style['--a'] = `${(i * 360) / n}deg`;
    if (on && span > 0 && k >= from) {
      style['--d'] = `${Math.round(((k - from) / span) * spread)}ms`;
    }
    return (
      <i
        key={i}
        className={on ? (k < lit - ANIMATED ? 'on still' : 'on') : undefined}
        style={style as CSSProperties}
      />
    );
  });

  const pct = r.known ? Math.floor(r.frac * 100) : null;
  const count =
    r.total != null && r.have != null
      ? `${fmtCount(Math.min(r.have, r.total))} of ${fmtCount(r.total)} pieces`
      : null;
  const meter = {
    role: 'progressbar',
    'aria-label': 'Video download',
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': pct ?? undefined,
    'aria-valuetext':
      [pct != null && `${pct}%`, count].filter(Boolean).join(', ') || undefined,
  } as const;

  const statusLine = (
    <p className="qdl-status" role="status" aria-live="polite" aria-atomic>
      {r.headline}
    </p>
  );
  const icon =
    r.phase === 'build' ? (
      <Film className="qdl-icon" />
    ) : (
      <RadioTower className="qdl-icon" />
    );
  const centre =
    pct != null && r.phase !== 'build' ? (
      <span className="qdl-num">
        {pct}
        <small>%</small>
      </span>
    ) : (
      <span className="qdl-num">{icon}</span>
    );

  return (
    <div
      className={`qdl qdl-${look}`}
      data-phase={r.phase}
      data-known={r.known}
      style={{ ['--cols' as string]: Math.min(n, look === 'white' || look === 'lite' ? 24 : 16) }}
    >
      {look === 'hub30' && (
        <>
          <div className="qdl-scrim" />
          <div className="qdl-tiles" aria-hidden>
            {cells}
          </div>
          <div className="qdl-sweep" aria-hidden />
          <div className="qdl-vignette" aria-hidden />
          <div className="qdl-center">
            <div className="qdl-orb" {...meter}>
              <span className="qdl-halo" />
              <svg className="qdl-ring" viewBox="0 0 100 100" aria-hidden>
                <circle className="track" cx="50" cy="50" r="48" />
                <circle
                  className={pct ? 'fill' : 'fill none'}
                  cx="50"
                  cy="50"
                  r="48"
                  pathLength={100}
                  strokeDasharray="100 100"
                  strokeDashoffset={100 - (pct ?? 0)}
                />
              </svg>
              <span className="qdl-comet" />
              {centre}
            </div>
            {statusLine}
            {count && (
              <p className="qdl-meta" aria-hidden>
                {count}
              </p>
            )}
          </div>
        </>
      )}

      {look === 'hub20' && (
        <>
          <div className="qdl-scrim" />
          <div className="qdl-center">
            <div className="qdl-orb" {...meter}>
              <svg className="qdl-ring" viewBox="22 22 44 44" aria-hidden>
                <circle className="track" cx="44" cy="44" r="20.2" />
                <circle
                  className="fill"
                  cx="44"
                  cy="44"
                  r="20.2"
                  pathLength={100}
                  strokeDasharray="100 100"
                  strokeDashoffset={100 - (pct ?? 0)}
                />
              </svg>
              {pct != null && r.phase !== 'build' && (
                <span className="qdl-num">{pct}%</span>
              )}
            </div>
            {statusLine}
            <div className="qdl-dots" aria-hidden>
              {cells}
            </div>
            {count && (
              <p className="qdl-meta" aria-hidden>
                {count}
              </p>
            )}
          </div>
        </>
      )}

      {look === 'black' && (
        <>
          <div className="qdl-scrim" />
          <div className="qdl-center">
            <div className="qdl-dial" {...meter}>
              {cells}
              <span className="qdl-orbit" aria-hidden />
              {centre}
            </div>
            {statusLine}
            {count && (
              <p className="qdl-meta" aria-hidden>
                {count}
              </p>
            )}
          </div>
        </>
      )}

      {(look === 'white' || look === 'lite') && (
        <>
          <div className="qdl-scrim" />
          <div className="qdl-center">
            {statusLine}
            <div className="qdl-grid" {...meter}>
              {cells}
            </div>
            {(pct != null || count) && (
              <p className="qdl-meta" aria-hidden>
                {pct != null && <b>{pct}%</b>}
                {count && <span>{count}</span>}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
