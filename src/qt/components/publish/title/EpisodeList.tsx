// The episodes of a series being published (Subscreen EpisodeDraftList): per row the file, its
// season and episode numbers, title, runtime and quality, reorder and remove. A table on wide
// screens, cards under 600 px.
import clsx from 'clsx';
import { ArrowDown, ArrowUp, Captions, X } from 'lucide-react';
import { memo, useCallback, useMemo, useState } from 'react';
import type { EpisodeDraft } from '../../../lib/subscreen/types/publish';
import { useSubDrafts } from '../../../lib/subtitles/drafts';
import { SubsRow } from '../../subtitles/SubsEdit';
import { FrameStrip } from './FrameStrip';
import type { TitlePort } from './port';
import { QualitySelect } from './QualitySelect';

/** Rows drawn at first; long series show the rest on request (up to 1000 episodes). */
const PAGE = 60;

function parseOptionalInt(value: string) {
  if (value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return undefined;
  return Math.floor(n);
}

export function EpisodeList({
  port,
  episodes,
  seriesTitle,
  disabled,
  onChange,
  onUseAsPoster,
  unplayable,
}: {
  port: TitlePort;
  episodes: EpisodeDraft[];
  /** Rows with a generated title follow this until their title is typed. */
  seriesTitle: string;
  disabled?: boolean;
  /**
   * Gets a change to apply to the newest list (a snapshot read may have landed since this render).
   * Like onUseAsPoster it should stay the same function, or every row is drawn again each time.
   */
  onChange: (change: (episodes: EpisodeDraft[]) => EpisodeDraft[]) => void;
  onUseAsPoster?: (image: string) => void;
  /** File keys Hub may not play. */
  unplayable?: Set<string>;
}) {
  const [shown, setShown] = useState(PAGE);
  const duplicates = useMemo(() => port.episodes.duplicateEpisodeCodes(episodes), [port, episodes]);
  const { formatEpisodeCode } = port.series;
  const { fileKey, autoEpisodeTitle, moveEpisodeDraft } = port.episodes;

  const update = useCallback(
    (index: number, patch: Partial<EpisodeDraft>) =>
      onChange((list) =>
        list.map((item, i) => {
          if (i !== index) return item;
          const next = { ...item, ...patch };
          if ('title' in patch) next.autoTitle = false;
          if (next.season != null && next.episode != null) next.episodeKind = 'episode';
          else if (next.episode == null) next.episodeKind = undefined;
          if (next.autoTitle) next.title = autoEpisodeTitle(next, seriesTitle);
          return next;
        }),
      ),
    [onChange, seriesTitle, autoEpisodeTitle],
  );
  const onMove = useCallback((index: number, offset: number) => onChange((list) => moveEpisodeDraft(list, index, offset)), [onChange, moveEpisodeDraft]);
  const onRemove = useCallback((index: number) => onChange((list) => list.filter((_, i) => i !== index)), [onChange]);

  return (
    <div className="pt-episodes">
      <ol className="pt-ep-list">
        {episodes.slice(0, shown).map((ep, index) => {
          const code = formatEpisodeCode(ep.season, ep.episode, ep.episodeKind);
          const key = fileKey(ep.file);
          return (
            <EpisodeRow
              key={key}
              port={port}
              ep={ep}
              index={index}
              last={index === episodes.length - 1}
              code={code}
              duplicate={Boolean(code && duplicates.has(code))}
              unplayable={Boolean(unplayable?.has(key))}
              disabled={disabled}
              update={update}
              onMove={onMove}
              onRemove={onRemove}
              onUseAsPoster={onUseAsPoster}
            />
          );
        })}
      </ol>
      {episodes.length > shown && (
        <button type="button" className="btn btn-sm pt-more" onClick={() => setShown((n) => n + PAGE * 4)}>
          Show {Math.min(PAGE * 4, episodes.length - shown)} more of {episodes.length}
        </button>
      )}
    </div>
  );
}

/** One episode. Drawn again only when it changed itself, not when another one's snapshots arrive. */
const EpisodeRow = memo(function EpisodeRow({
  port,
  ep,
  index,
  last,
  code,
  duplicate,
  unplayable,
  disabled,
  update,
  onMove,
  onRemove,
  onUseAsPoster,
}: {
  port: TitlePort;
  ep: EpisodeDraft;
  index: number;
  last: boolean;
  /** "S01E02", when numbered. */
  code: string;
  /** Another episode has the same code. */
  duplicate: boolean;
  unplayable: boolean;
  disabled?: boolean;
  update: (index: number, patch: Partial<EpisodeDraft>) => void;
  onMove: (index: number, offset: number) => void;
  onRemove: (index: number) => void;
  onUseAsPoster?: (image: string) => void;
}) {
  const done = ep.frames?.status === 'done';
  const subs = useSubDrafts().filter((d) => d.target === ep.file);
  const [subsOpen, setSubsOpen] = useState(false);
  const unfinished = subs.some((d) => d.problem || !d.tag);
  const meta = done && ep.frames?.readable ? port.media.formatDuration(ep.frames.duration) : '';
  return (
    <li className={clsx('pt-ep', duplicate && 'dup')} aria-label={`Episode ${index + 1}`}>
      <span className="pt-ep-n" aria-hidden="true">
        {index + 1}
      </span>
      <div className="pt-ep-file">
        <span className="pt-ep-name truncate" title={ep.file.name}>
          {ep.file.name}
        </span>
        <span className="pt-ep-meta">
          <span>{port.episodes.formatFileSize(ep.file.size)}</span>
          {meta && <span>{meta}</span>}
          {code && <span className="pt-tag">{code}</span>}
          {duplicate && <span className="pt-tag warn">Duplicate</span>}
          {unplayable && <span className="pt-tag warn">Won’t play in Hub</span>}
        </span>
      </div>
      <label className="pt-ep-title">
        <span className="pt-ep-label">Title</span>
        <input className="input" value={ep.title} disabled={disabled} maxLength={120} aria-label={`Episode ${index + 1} title`} onChange={(e) => update(index, { title: e.target.value.replace(/\s*\n\s*/g, ' ') })} />
        {ep.autoTitle && <small className="pt-muted">Follows the series title until you edit it</small>}
      </label>
      <label className="pt-ep-num">
        <span className="pt-ep-label">Season</span>
        <input className="input" type="number" min={1} inputMode="numeric" value={ep.season ?? ''} disabled={disabled} aria-label={`Episode ${index + 1} season`} onChange={(e) => update(index, { season: parseOptionalInt(e.target.value) })} />
      </label>
      <label className="pt-ep-num">
        <span className="pt-ep-label">Episode</span>
        <input className="input" type="number" min={1} inputMode="numeric" value={ep.episode ?? ''} disabled={disabled} aria-label={`Episode ${index + 1} number`} onChange={(e) => update(index, { episode: parseOptionalInt(e.target.value) })} />
      </label>
      <div className="pt-ep-quality">
        <span className="pt-ep-label">Quality</span>
        <QualitySelect
          port={port}
          frames={ep.frames}
          disabled={disabled}
          label={`Episode ${index + 1} quality`}
          onChange={(quality) => ep.frames && update(index, { frames: { ...ep.frames, quality } })}
        />
      </div>
      <div className="pt-ep-actions">
        <button type="button" className={clsx('icon-btn sm pt-ep-subs', subs.length > 0 && 'on', unfinished && 'bad')} aria-label={`Subtitles of episode ${index + 1} (${subs.length})`} aria-expanded={subsOpen || unfinished} data-tip={`Subtitles (${subs.length})`} disabled={disabled} onClick={() => setSubsOpen((x) => !x)}>
          <Captions aria-hidden="true" />
          {subs.length > 0 && <span>{subs.length}</span>}
        </button>
        <button type="button" className="icon-btn sm" aria-label={`Move episode ${index + 1} up`} disabled={disabled || index === 0} onClick={() => onMove(index, -1)}>
          <ArrowUp aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn sm" aria-label={`Move episode ${index + 1} down`} disabled={disabled || last} onClick={() => onMove(index, 1)}>
          <ArrowDown aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn sm" aria-label={`Remove ${ep.file.name}`} disabled={disabled} onClick={() => onRemove(index)}>
          <X aria-hidden="true" />
        </button>
      </div>
      {(subsOpen || unfinished) && (
        <div className="pt-ep-frames">
          <SubsRow target={ep.file} duration={done && ep.frames?.readable ? ep.frames.duration : null} disabled={disabled} showErrors />
        </div>
      )}
      {ep.frames && (!done || !ep.frames.readable || onUseAsPoster) && (
        <div className="pt-ep-frames">
          <FrameStrip port={port} frames={ep.frames} onUseAsPoster={onUseAsPoster} />
        </div>
      )}
    </li>
  );
});
