// The hearts (or the Rev's own like emoji) that pop where a Rev was double-tapped, as Torq draws
// them: the heart, a ring round it and eight sparks.
import { useId, type CSSProperties } from 'react';

/** How long one stays (ms; rev-viewer.css). */
export const HEART_MS = 950;

export interface RevHeart {
  id: number;
  /** Where the double tap was (px from the Rev's top left). */
  x: number;
  y: number;
  /** A little tilt (degrees), so several do not look stamped. */
  tilt: number;
  emoji?: string;
}

const PATH =
  'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';
const SPARKS = ['#ff4d6d', '#ffb347', '#ffffff', '#ff7aa2'];

function Heart({ x, y, tilt, emoji }: RevHeart) {
  const shade = `rv-heart-${useId().replace(/[^\w-]/g, '')}`;
  return (
    <span
      className="rv-heart"
      style={{ left: x, top: y, '--tilt': `${tilt}deg` } as CSSProperties}
      aria-hidden
    >
      <i className="rv-heart-ring" />
      {Array.from({ length: 8 }, (_, i) => (
        <i
          key={i}
          className="rv-heart-spark"
          style={
            {
              background: SPARKS[i % SPARKS.length],
              '--angle': `${45 * i + tilt}deg`,
              '--reach': `${-(70 + (i % 3) * 14)}px`,
            } as CSSProperties
          }
        />
      ))}
      {emoji ? (
        <b className="rv-heart-emoji">{emoji}</b>
      ) : (
        <svg className="rv-heart-shape" viewBox="0 0 24 24">
          <defs>
            <linearGradient id={shade} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ff6a88" />
              <stop offset="0.55" stopColor="#ff2d55" />
              <stop offset="1" stopColor="#e0004d" />
            </linearGradient>
          </defs>
          <path d={PATH} fill={`url(#${shade})`} />
        </svg>
      )}
    </span>
  );
}

export function RevHearts({ hearts }: { hearts: readonly RevHeart[] }) {
  return hearts.map((h) => <Heart key={h.id} {...h} />);
}
