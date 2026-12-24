import type { Track } from '../../lib/subtitles/describe';
import { trackName } from '../../lib/subtitles/languages';
import { KindIcon, kindInfo } from './KindIcon';

/** "English (India), for deaf and hard of hearing, by Simon James": the row's spoken label. */
export function trackAria(t: Track, opts: { community?: boolean } = {}): string {
  const n = trackName(t.tag);
  const k = kindInfo(t.kind, t.auto, t.from);
  return [n.title, k.spoken, t.label ? `“${t.label}”` : '', opts.community ? `by ${t.name}` : ''].filter(Boolean).join(', ');
}

/** "English (India) · CC": for the flash and short mentions. */
export function trackShort(t: Track): string {
  const k = kindInfo(t.kind, t.auto, t.from);
  return [trackName(t.tag).name, k.pill].filter(Boolean).join(' · ');
}

const when = (ms: number) => {
  try {
    return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
};

/**
 * A track: kind icon, name, pills and kind pill on line 1; on line 2 the language's own name, the
 * label, "by <name>" for the community and, when two rows still read the same, the date.
 */
export function TrackLabel({ track, community, showDate, compact }: { track: Track; community?: boolean; showDate?: boolean; compact?: boolean }) {
  const n = trackName(track.tag);
  const k = kindInfo(track.kind, track.auto, track.from);
  const by = community ? `by ${track.name}` : '';
  const date = showDate ? when(track.updated ?? track.created) : '';
  const line2 = !compact && (n.autonym || track.label || by || date);
  return (
    <span className="qp-subs-label">
      <span className="qp-subs-l1">
        <KindIcon kind={track.kind} auto={track.auto} />
        <span className="qp-subs-name">{n.name}</span>
        {n.pills.map((p) => (
          <span key={p} className="qp-subs-pill" aria-hidden="true">
            {p}
          </span>
        ))}
        {k.pill && (
          <span className="qp-subs-pill qp-subs-kindpill" aria-hidden="true" title={k.help}>
            {k.pill}
          </span>
        )}
      </span>
      {line2 && (
        <span className="qp-subs-l2">
          {n.autonym && (
            <span className="qp-subs-autonym" lang={track.tag ?? undefined} dir={n.dir}>
              {n.autonym}
            </span>
          )}
          {track.label && <span className="qp-subs-userlabel">“{track.label}”</span>}
          {by && <span className="qp-subs-by">{by}</span>}
          {date && <span className="qp-subs-date">{date}</span>}
        </span>
      )}
    </span>
  );
}
