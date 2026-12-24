// One picked video in the publish window: its thumbnail, title and description, and under
// "More options" its link and the videos that play after it.
import clsx from 'clsx';
import { AlertTriangle, ChevronDown, Film, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { MentionBox } from '../MentionBox';
import { normalizeLink } from '../../lib/videoLinks';
import { bytes, duration as clock } from '../../lib/format';
import type { WatchNextRef } from '../../lib/metaDoc';
import { oneLine, TITLE_MAX } from '../../lib/publishVideo';
import { WatchNextPicker, type WatchNextLocal } from '../WatchNextPicker';
import { SubsRow } from '../subtitles/SubsEdit';
import { needsPicture, type Item, type ItemAction } from './items';
import { ThumbPicker, ThumbsToCome } from './ThumbPicker';

const PHASE_TEXT: Record<Item['phase'], string> = {
  waiting: 'Waiting…',
  checking: 'Checking the file…',
  reading: 'Taking thumbnails…',
  ready: '',
  failed: '',
};

export interface ItemPicks {
  /** The chosen ones, under their current listing keys. */
  value: WatchNextRef[];
  /** Its own future listing key (never offered as its own pick). */
  self: WatchNextRef | null;
  /** The other videos of this publish. */
  local: WatchNextLocal[];
}

export function ItemCard({
  item,
  index,
  count,
  showErrors,
  dispatch,
  onError,
  owner,
  picksOf,
}: {
  item: Item;
  index: number;
  count: number;
  showErrors: boolean;
  dispatch: (a: ItemAction) => void;
  onError: (message: string) => void;
  /** The name it is published as: their newest videos are offered as picks. */
  owner: string | null;
  /** Its watch-next picks, and what may be picked: asked only while its options are open. */
  picksOf: (item: Item) => ItemPicks;
}) {
  const id = useId();
  const [more, setMore] = useState(false);
  const update = (patch: Partial<Item>) =>
    dispatch({ type: 'update', key: item.key, patch });
  const titleError =
    showErrors && item.phase !== 'failed' && !item.title.trim()
      ? 'Add a title.'
      : null;
  const coverError =
    showErrors && item.phase === 'ready' && !item.cover
      ? 'Choose a thumbnail: this file has no picture of its own.'
      : null;
  const busy = item.phase !== 'ready' && item.phase !== 'failed';
  const [linkLeft, setLinkLeft] = useState(false);
  const linkCheck = item.link.trim() ? normalizeLink(item.link) : null;
  const linkError =
    item.phase !== 'failed' && (showErrors || linkLeft) && linkCheck && !linkCheck.ok
      ? linkCheck.error
      : null;
  // Opens by itself when its link needs fixing, so Publish can take the user to it; it stays open
  // once the link is fixed (set while rendering, so the field never unmounts mid-typing).
  if (linkError && !more) setMore(true);
  const open = more || Boolean(linkError);
  const picks = open && item.phase !== 'failed' ? picksOf(item) : null;
  const label = count > 1 ? `Video ${index + 1} of ${count}` : 'Video';

  return (
    <li
      className={clsx('pub-item', item.phase === 'failed' && 'failed')}
      aria-label={label}
    >
      <div className="pub-item-media">
        <div className="pub-preview">
          {item.cover ? (
            <img
              src={item.cover}
              alt={`Thumbnail of ${item.title || item.file.name}`}
            />
          ) : busy ? null : (
            <div className="pub-preview-empty" aria-hidden="true">
              <Film />
            </div>
          )}
          {busy && (
            <div className="pub-preview-busy" role="status">
              <span className="spinner" aria-hidden="true" />
              <span>{PHASE_TEXT[item.phase]}</span>
              <span className="pub-bar" aria-hidden="true">
                <span
                  style={{ width: `${Math.round(item.progress * 100)}%` }}
                />
              </span>
            </div>
          )}
          {item.duration > 0 && (
            <span className="pub-duration">{clock(item.duration)}</span>
          )}
        </div>
        {busy && <ThumbsToCome />}
        {item.phase === 'ready' && (
          <ThumbPicker
            file={item.file}
            title={item.title}
            frames={item.frames}
            custom={item.custom}
            cover={item.cover}
            length={item.duration}
            onPick={(cover) => update({ cover })}
            onCustom={(custom) => update({ custom, cover: custom.cover })}
            onUseForAll={
              count > 1 && item.custom
                ? () => dispatch({ type: 'coverAll', custom: item.custom! })
                : undefined
            }
            onError={onError}
          />
        )}
        {coverError && (
          <p className="pub-error" role="alert">
            {coverError}
          </p>
        )}
      </div>

      <div className="pub-item-fields">
        {item.phase === 'failed' ? (
          <div className="pub-note danger" role="alert">
            <AlertTriangle aria-hidden="true" />
            <div>
              <strong>{item.file.name} can’t be published.</strong>{' '}
              {item.problem}
            </div>
          </div>
        ) : (
          <>
            <div className="pub-field">
              <div className="pub-label-row">
                <label htmlFor={`${id}-title`}>Title</label>
                <span
                  className={clsx(
                    'pub-count',
                    item.title.length > TITLE_MAX - 20 && 'near'
                  )}
                  aria-hidden="true"
                >
                  {item.title.length}/{TITLE_MAX}
                </span>
              </div>
              <input
                id={`${id}-title`}
                className={clsx('input', titleError && 'invalid')}
                value={item.title}
                maxLength={TITLE_MAX}
                autoComplete="off"
                required
                aria-invalid={Boolean(titleError)}
                aria-describedby={titleError ? `${id}-title-err` : undefined}
                data-pub-invalid={titleError ? 'true' : undefined}
                onChange={(e) => update({ title: oneLine(e.target.value) })}
              />
              {titleError && (
                <p id={`${id}-title-err`} className="pub-error">
                  {titleError}
                </p>
              )}
            </div>
            <div className="pub-field">
              <label htmlFor={`${id}-desc`}>
                Description <span className="pub-optional">optional</span>
              </label>
              <MentionBox
                id={`${id}-desc`}
                rows={count > 1 ? 2 : 4}
                value={item.description}
                placeholder="Tell viewers about your video"
                onText={(description) => update({ description })}
              />
            </div>
            {needsPicture(item) && (
              <div className="pub-note warning">
                <AlertTriangle aria-hidden="true" />
                <div>This file has no picture of its own: choose an image for its thumbnail.</div>
              </div>
            )}
            {item.warning && (
              <div className="pub-note warning">
                <AlertTriangle aria-hidden="true" />
                <div>{item.warning}</div>
              </div>
            )}
            <SubsRow target={item.file} duration={item.duration || null} showErrors={showErrors} />
            <button
              type="button"
              className={clsx('pub-more pub-item-more', open && 'open')}
              aria-expanded={open}
              aria-controls={`${id}-more`}
              onClick={() => setMore(!open)}
            >
              <span>More options</span>
              <span className="pub-more-sum">
                {[
                  item.link.trim() && 'link',
                  item.watchNext.length > 0 && `watch next: ${item.watchNext.length}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <ChevronDown aria-hidden="true" />
            </button>
            {picks && (
              <div id={`${id}-more`} className="pub-item-more-body">
                <div className="pub-field">
                  <label htmlFor={`${id}-link`}>
                    Link <span className="pub-optional">optional</span>
                  </label>
                  <input
                    id={`${id}-link`}
                    className={clsx('input', linkError && 'invalid')}
                    value={item.link}
                    placeholder="qortal://APP/…"
                    inputMode="url"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    aria-invalid={Boolean(linkError)}
                    aria-describedby={`${id}-link-${linkError ? 'err' : 'hint'}`}
                    data-pub-invalid={linkError ? 'true' : undefined}
                    onChange={(e) => update({ link: e.target.value })}
                    onBlur={() => {
                      setLinkLeft(true);
                      // Written the way it will be published (qortal://APP/…).
                      if (linkCheck?.ok && linkCheck.url !== item.link) update({ link: linkCheck.url });
                    }}
                  />
                  {linkError ? (
                    <p id={`${id}-link-err`} className="pub-error">
                      {linkError}
                    </p>
                  ) : (
                    <p id={`${id}-link-hint`} className="pub-hint">
                      A Q-App, website or group on Qortal (qortal://…), or a web page. It is added as the
                      last line of the description, so viewers on every Q-Tube see it.
                    </p>
                  )}
                  {count > 1 && linkCheck?.ok && (
                    <button
                      type="button"
                      className="pub-link pub-link-all"
                      onClick={() => dispatch({ type: 'linkAll', link: linkCheck.url })}
                    >
                      Use this link for all videos
                    </button>
                  )}
                </div>
                <WatchNextPicker
                  value={picks.value}
                  onChange={(value) =>
                    dispatch({ type: 'watchNext', key: item.key, value })
                  }
                  owner={owner}
                  exclude={
                    picks.self
                      ? {
                          name: picks.self.name,
                          metadataId: picks.self.identifier,
                        }
                      : undefined
                  }
                  local={picks.local}
                />
              </div>
            )}
          </>
        )}
        <div className="pub-item-meta">
          <span className="pub-file" title={item.file.name}>
            {item.file.name}
          </span>
          <span aria-hidden="true">·</span>
          <span>{bytes(item.file.size)}</span>
          <button
            type="button"
            className="pub-remove"
            aria-label={`Remove ${item.file.name}`}
            onClick={() => dispatch({ type: 'remove', key: item.key })}
          >
            <Trash2 aria-hidden="true" />
            <span>Remove</span>
          </button>
        </div>
      </div>
    </li>
  );
}
