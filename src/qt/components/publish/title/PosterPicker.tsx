// The poster of a movie or series (Subscreen PosterPicker): a 2:3 tile that takes a dropped or
// chosen image, or one of the video's snapshots, with a crop for landscape pictures. Emits a WebP
// data URL compressed with Subscreen's settings.
import clsx from 'clsx';
import { Crop, ImagePlus, Trash2 } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { toast } from '../../../lib/store';
import type { TitlePort } from './port';
import { useFileDrop } from './useTitleForm';
import { compressImage, cropToPoster, MAX_IMAGE_BYTES } from './util';

export function PosterPicker({
  port,
  value,
  onChange,
  onBusy,
  disabled,
  fallback,
  frames,
}: {
  port: TitlePort;
  value?: string;
  onChange: (value: string | undefined) => void;
  /** While an image is prepared or cropped: Review waits, or it would plan without the poster. */
  onBusy: (busy: boolean) => void;
  disabled?: boolean;
  /** The first snapshot, shown faintly until a poster is chosen. */
  fallback?: string;
  /** Snapshots of the video that can be used as the poster. */
  frames?: string[];
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusyHere] = useState(false);
  const [cropping, setCropping] = useState(false);
  const [offset, setOffset] = useState(50);
  const locked = Boolean(disabled || busy);
  const setBusy = (b: boolean) => {
    setBusyHere(b);
    onBusy(b);
  };

  const take = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (!images.length) {
      toast.error('Poster', 'Choose an image file (JPG, PNG or WebP).');
      return;
    }
    const fitting = images.filter((f) => f.size <= MAX_IMAGE_BYTES);
    if (!fitting.length) {
      toast.error('Poster', 'Images up to 10 MB, please.');
      return;
    }
    setBusy(true);
    try {
      const posters = (await Promise.all(fitting.slice(0, 8).map((f) => compressImage(f).catch(() => '')))).filter(Boolean);
      if (!posters.length) throw new Error('unreadable');
      // Several images at once: the most vertical one makes the poster.
      const best = port.posters.pickVerticalPoster(posters.map((poster) => ({ poster }))).poster ?? posters[0];
      onChange(best);
      setCropping(false);
      setOffset(50);
    } catch {
      toast.error('Poster', 'Could not read that image. Try a JPG or PNG.');
    } finally {
      setBusy(false);
    }
  };
  const drop = useFileDrop((files) => void take(files), locked);

  const applyCrop = async () => {
    if (!value) return;
    setBusy(true);
    try {
      onChange(await cropToPoster(value, offset));
      setCropping(false);
    } catch {
      toast.error('Poster', 'Could not crop that image.');
    } finally {
      setBusy(false);
    }
  };

  const size = port.posters.readImageSize(value);
  const landscape = Boolean(size && size.width > size.height * 1.05);
  const open = () => !locked && input.current?.click();

  return (
    <div className="pt-poster">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={value ? 'Change poster' : 'Choose poster'}
        aria-disabled={disabled || undefined}
        className={clsx('pt-poster-tile', value && 'has', drop.over && 'over')}
        onClick={open}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            open();
          }
        }}
        {...drop.props}
      >
        {value ? (
          <img src={value} alt="Poster preview" style={cropping ? { objectPosition: `${offset}% 50%` } : undefined} />
        ) : (
          <>
            {fallback && <img className="pt-poster-fallback" src={fallback} alt="" />}
            <span className="pt-poster-empty">
              <ImagePlus aria-hidden="true" />
              <b>Add poster</b>
              <small>{fallback ? 'Until you add one, the first snapshot is used.' : 'Drop an image or choose one. Vertical 2:3 works best.'}</small>
            </span>
          </>
        )}
        {busy && (
          <span className="pt-poster-busy" role="status">
            <span className="spinner" aria-hidden="true" />
            <span className="sr-only">Preparing image</span>
          </span>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) void take(files);
        }}
      />

      {cropping && value ? (
        <div className="pt-crop">
          <label htmlFor={`${id}-crop`}>Slide to choose the part to keep</label>
          <input id={`${id}-crop`} type="range" min={0} max={100} value={offset} onChange={(e) => setOffset(Number(e.target.value))} />
          <div className="pt-row">
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void applyCrop()}>
              Apply crop
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setCropping(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="pt-row pt-poster-actions">
          <button type="button" className="btn btn-sm" disabled={locked} onClick={open}>
            {value ? 'Change' : 'Choose image'}
          </button>
          {value && landscape && (
            <button type="button" className="btn btn-sm" disabled={locked} onClick={() => setCropping(true)} aria-label="Crop to poster" title="Crop to poster">
              <Crop aria-hidden="true" />
            </button>
          )}
          {value && (
            <button type="button" className="btn btn-sm btn-ghost" disabled={locked} onClick={() => onChange(undefined)} aria-label="Remove poster" title="Remove poster">
              <Trash2 aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {frames && frames.length > 0 && !cropping && (
        <div className="pt-poster-frames">
          <span>Or pick a frame</span>
          <div className="pt-frames-row">
            {frames.map((image, i) => (
              <button key={i} type="button" className="pt-frame" disabled={locked} aria-label={`Use frame ${i + 1} as the poster`} onClick={() => {
                onChange(image);
                setOffset(50);
                setCropping(true);
              }}>
                <img src={image} alt="" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
