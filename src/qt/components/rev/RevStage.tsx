import clsx from 'clsx';
import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
  type VideoHTMLAttributes,
} from 'react';
import {
  stageBox,
  type RevFrame,
  type RevLayer,
  type RevTextLayer,
} from '../../lib/rev';
import { channelPath, Link } from '../../lib/router';
import { RichText } from '../RichText';

const SANS = "Inter, 'Segoe UI', ui-sans-serif, system-ui, sans-serif";
const FONTS: Record<RevTextLayer['style'], CSSProperties> = {
  classic: { fontFamily: SANS, fontWeight: 600 },
  strong: {
    fontFamily: SANS,
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: '-0.01em',
  },
  serif: {
    fontFamily: "Georgia, 'Noto Serif', 'Times New Roman', serif",
    fontWeight: 600,
    fontStyle: 'italic',
  },
  mono: {
    fontFamily:
      "ui-monospace, 'SFMono-Regular', 'Roboto Mono', 'Noto Sans Mono', Menlo, Consolas, monospace",
    fontWeight: 500,
  },
  neon: { fontFamily: SANS, fontWeight: 700 },
};

const rgba = (hex: string, a: number) =>
  /^#[0-9a-f]{6}$/i.test(hex)
    ? `rgba(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)}, ${a})`
    : `rgba(0, 0, 0, ${a})`;

const luminance = (hex: string) => {
  const c = (i: number) => {
    const n = parseInt(hex.slice(i, i + 2), 16) / 255;
    return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * c(1) + 0.7152 * c(3) + 0.0722 * c(5);
};

const mix = (hex: string, t: number) => {
  const c = (i: number) =>
    Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t) + 255 * t)
      .toString(16)
      .padStart(2, '0');
  return `#${c(1)}${c(3)}${c(5)}`;
};

/** Text colours as Torq draws them. */
function textPaint(l: RevTextLayer): CSSProperties {
  const bg = l.backgroundColor;
  if (l.style === 'neon')
    return {
      color: mix(l.color, 0.7),
      textShadow: `0 0 0.06em #ffffff, 0 0 0.2em ${l.color}, 0 0 0.5em ${l.color}, 0 0 1em ${l.color}`,
      ...(l.background !== 'none'
        ? {
            backgroundColor: rgba(
              bg ?? '#000000',
              l.background === 'solid' && bg ? 0.85 : 0.55
            ),
          }
        : {}),
    };
  if (l.background === 'solid')
    return bg
      ? { color: l.color, backgroundColor: bg }
      : {
          color: luminance(l.color) > 0.45 ? '#111111' : '#ffffff',
          backgroundColor: l.color,
        };
  if (l.background === 'soft')
    return { color: l.color, backgroundColor: rgba(bg ?? '#000000', 0.55) };
  return { color: l.color, textShadow: '0 0.04em 0.3em rgba(0, 0, 0, 0.35)' };
}

function Layer({ layer, links }: { layer: RevLayer; links?: boolean }) {
  const place: CSSProperties = {
    left: layer.x,
    top: layer.y,
    transform: `translate(-50%, -50%) rotate(${layer.rotation}deg) scale(${layer.scale})`,
  };
  if (layer.type === 'emoji')
    return (
      <div className="rev-layer rev-layer-emoji" style={place}>
        {layer.emoji}
      </div>
    );
  if (layer.type === 'mention')
    return links ? (
      <Link
        to={channelPath(layer.name)}
        className="rev-layer rev-layer-mention"
        style={place}
      >
        @{layer.name}
      </Link>
    ) : (
      <div className="rev-layer rev-layer-mention" style={place}>
        @{layer.name}
      </div>
    );
  const paint = textPaint(layer);
  const band = Boolean(paint.backgroundColor);
  return (
    <div className="rev-layer" style={place}>
      <div
        className="rev-layer-text"
        style={{
          ...FONTS[layer.style],
          fontSize: layer.size,
          lineHeight: band ? 1.42 : 1.18,
          textAlign: layer.align,
        }}
      >
        <span style={{ ...paint, padding: band ? '0.1em 0.36em' : undefined }}>
          {links ? (
            <RichText text={layer.text} mentions elsewhere />
          ) : (
            layer.text
          )}
        </span>
      </div>
    </div>
  );
}

/** The words and stickers over a Rev, on its 1080x1920 stage. */
export function RevLayers({
  layers,
  links,
}: {
  layers: readonly RevLayer[];
  /** Names and links in them can be pressed. */
  links?: boolean;
}) {
  return layers.map((l) => <Layer key={l.id} layer={l} links={links} />);
}

/** The video covers the whole stage: nothing behind it ever shows. */
const fills = (
  place: { width: number; height: number },
  { media: m }: RevFrame
) =>
  m.rotation === 0 &&
  2 * Math.max(m.x, 1080 - m.x) <= place.width * m.scale &&
  2 * Math.max(m.y, 1920 - m.y) <= place.height * m.scale;

/**
 * A Rev drawn as Torq draws it: a 1080x1920 stage scaled to fit its box, the poster blurred
 * behind, the video placed by the Rev's frame, then the drawing and the text on top. Until the
 * video shows a picture, the sharp poster stands in for it.
 *
 * The pictures are laid out at the size they show; only the words are scaled as one sheet. Scaled
 * as a whole, a phone keeps each stage at its full size while the Revs turn: taller than its
 * graphics can (4096 pixels), so the picture lost its foot, and so large that names and buttons
 * went missing.
 */
export function RevStage({
  media,
  frame,
  layers = [],
  posterSrc,
  drawingSrc,
  videoSrc,
  videoKey,
  videoRef,
  videoProps,
  showing,
  links,
  children,
  className,
}: {
  media: { width: number; height: number } | null;
  frame: RevFrame | null;
  layers?: RevLayer[];
  posterSrc: string | null;
  drawingSrc?: string | null;
  videoSrc?: string | null;
  /** Another one: a new <video> takes this one's place. */
  videoKey?: number;
  videoRef?: Ref<HTMLVideoElement>;
  videoProps?: VideoHTMLAttributes<HTMLVideoElement>;
  /** The video has a picture: hide the stand-in poster (kept while no video is mounted). */
  showing?: boolean;
  /** Names and links in its words can be pressed. */
  links?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () =>
      setScale(Math.min(el.clientWidth / 1080, el.clientHeight / 1920) || 0);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const blur = !frame || frame.background === 'blur';
  const place = media && frame ? stageBox(media) : null;
  return (
    <div ref={box} className={clsx('rev-stage-box', className)}>
      <div
        className="rev-stage"
        style={{
          width: 1080 * scale,
          height: 1920 * scale,
          backgroundColor: blur ? undefined : frame?.background,
        }}
      >
        {blur && posterSrc && !(place && frame && fills(place, frame)) && (
          <img
            className="rev-stage-backdrop"
            style={{ filter: `blur(${64 * scale}px) brightness(0.82)` }}
            src={posterSrc}
            alt=""
          />
        )}
        {place && frame && (
          <div
            className="rev-stage-media"
            style={{
              left: frame.media.x * scale,
              top: frame.media.y * scale,
              width: place.width * scale,
              height: place.height * scale,
              transform: `translate(-50%, -50%) rotate(${frame.media.rotation}deg) scale(${frame.media.scale})`,
            }}
          >
            {videoSrc && (
              <video
                key={videoKey}
                ref={videoRef}
                src={videoSrc}
                playsInline
                preload="auto"
                {...videoProps}
              />
            )}
          </div>
        )}
        {posterSrc && (
          <img
            className={clsx(
              'rev-stage-poster',
              showing && videoSrc && 'hidden'
            )}
            src={posterSrc}
            alt=""
            decoding="sync"
          />
        )}
        {drawingSrc && (
          <img className="rev-stage-drawing" src={drawingSrc} alt="" />
        )}
        {layers.length > 0 && (
          <div
            className="rev-stage-words"
            style={{ transform: `scale(${scale})` }}
          >
            <RevLayers layers={layers} links={links} />
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
