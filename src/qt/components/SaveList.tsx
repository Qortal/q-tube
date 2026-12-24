// Downloads at the top of Notifications: each saved video or sound with its picture as it goes
// (getting the file ready, downloading, the host saving it: a ring over the picture shows how far),
// then how it ended with the file's name and where it went: downloaded, handed to the host (which
// saves it without saying when it is done), could not download with why, or cancelled.
// lib/saveNotes.ts keeps them, lib/saves.ts does the saving.
import clsx from 'clsx';
import { Ban, Check, Download, Film, Music, WifiOff, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { bytes, timeAgo } from '../lib/format';
import { navigate } from '../lib/router';
import { cancelSave, clearSaves, dismissSave, isRunning, markSavesSeen, useSaveNotes, type SaveNote } from '../lib/saveNotes';
import { saveAgain } from '../lib/saves';
import { hasQortal, isGo } from '../lib/core';
import { IconButton } from './ui';
import { Thumb, useVisible } from './VideoCard';

/** Who saves the file: Qortal GO, Qortal Hub, or the browser when Q-Tube runs in neither. */
const hostName = () => (isGo() ? 'Qortal GO' : hasQortal() ? 'Qortal Hub' : 'the browser');

/**
 * Handed over, not known to be written: a whole file is answered as soon as the host takes it
 * (Qortal Hub before its Save window opens, Qortal GO before it writes it).
 */
const handedOver = (n: SaveNote) => n.stage === 'saved' && n.written === false;

/** Where the save is, in words. */
function stateText(n: SaveNote): string {
  const sound = n.target.what === 'audio';
  switch (n.stage) {
    case 'wait':
      return n.note || 'Getting the file ready…';
    case 'fetch':
      return n.note || (sound ? 'Taking the sound out of the video' : 'Downloading');
    case 'save':
      return hasQortal() ? `Waiting for ${hostName()} to save it…` : 'Saving…';
    case 'saved': {
      if (n.cut) return `Q-Tube closed while ${hostName()} was saving it · see that it is there`;
      if (handedOver(n)) return `Handed to ${hostName()}${n.hostNotes ? ' · follow it in its notifications' : ''}`;
      return `${sound ? 'Sound' : 'Video'} downloaded${n.hostNotes ? ' · open it from Qortal GO’s notifications' : ''}`;
    }
    case 'failed':
      return `Could not download${n.error ? ` · ${n.error}` : ''}`;
    case 'cancelled':
      return 'Cancelled';
  }
}

/** How far it is, in pieces or in bytes. */
function farText(n: SaveNote): string | undefined {
  if (n.detail) return n.detail;
  // The percentage is in the ring.
  if (n.stage !== 'fetch' || n.progress == null || !n.size || n.target.what !== 'video') return undefined;
  return n.progress > 0 ? `${bytes(n.size * n.progress)} of ${bytes(n.size)}` : bytes(n.size);
}

/** Where the file went, or where to look for it. */
function whereText(n: SaveNote): string | null {
  if (n.stage !== 'saved' || n.cut) return null;
  if (handedOver(n)) {
    if (isGo()) return n.where ? `saving to ${n.where}` : null;
    return hasQortal() ? 'choose the folder in Hub’s Save window' : 'see the browser’s downloads';
  }
  return n.where || (isGo() ? null : 'in the folder you picked');
}

const STAGE_ICON = {
  saved: <Check />,
  handed: <Download />,
  failed: <X />,
  cancelled: <Ban />,
} as const;

const RING = 2 * Math.PI * 16;

/** How far a running save is, over its picture: a ring with the percentage in it (turning while that is not known, still without a connection). */
function SaveRing({ value, held }: { value: number | null; held?: boolean }) {
  const p = value == null ? null : Math.round(value * 100);
  return (
    <span className={clsx('save-ring', value == null && !held && 'turning')} role="progressbar" aria-label="Downloaded" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p ?? undefined}>
      <svg viewBox="0 0 38 38" aria-hidden="true">
        <circle cx="19" cy="19" r="16" />
        <circle className="save-ring-on" cx="19" cy="19" r="16" strokeDasharray={RING} strokeDashoffset={RING * (1 - (value ?? (held ? 0 : 0.25)))} />
      </svg>
      {held ? <WifiOff aria-hidden="true" /> : p != null && <b aria-hidden="true">{p}</b>}
    </span>
  );
}

/** Its picture: the video's own, with the ring while it runs and a mark for how it ended; a note on a sound's. */
function SavePic({ n, visible, onOpen }: { n: SaveNote; visible: boolean; onOpen?: () => void }) {
  const running = isRunning(n);
  const sound = n.target.what === 'audio';
  const end = handedOver(n) ? 'handed' : n.stage;
  return (
    <span className={clsx('save-pic', running && 'running', onOpen && 'opens')} onClick={onOpen}>
      {n.target.listing ? (
        <Thumb name={n.target.listing.name} metadataId={n.target.listing.metadataId} visible={visible} hoverable={false} progress={0} />
      ) : (
        <span className="note-tile" aria-hidden="true">
          {sound ? <Music /> : <Film />}
        </span>
      )}
      {sound && n.target.listing && (
        <span className="save-sound" aria-hidden="true">
          <Music />
        </span>
      )}
      {running ? (
        <SaveRing value={n.stage === 'save' ? null : n.progress} held={n.held} />
      ) : (
        <span className={clsx('note-kind', `is-save-${end}`)} aria-hidden="true">
          {STAGE_ICON[end as keyof typeof STAGE_ICON]}
        </span>
      )}
    </span>
  );
}

/** `short` (the list under the bell): no file name or folder, and only Cancel, Try again or, when it may not be there, Download again. */
function SaveRow({ n, fresh, short }: { n: SaveNote; fresh: boolean; short?: boolean }) {
  const [ref, visible] = useVisible<HTMLLIElement>('600px');
  const running = isRunning(n);
  const sound = n.target.what === 'audio';
  const where = short ? null : whereText(n);
  const file = short ? undefined : n.filename;
  const far = running ? farText(n) : undefined;
  const open = n.target.open ? () => navigate(n.target.open!) : undefined;
  return (
    <li ref={ref} className="note-item" data-save={n.stage} data-handed={handedOver(n) || undefined} data-held={(running && n.held) || undefined}>
      <div className={clsx('note-row save-row', fresh && 'unread', running && 'running')} role="group" aria-label={`${sound ? 'Sound' : 'Video'}: ${n.target.title}`}>
        <SavePic n={n} visible={visible} onOpen={open} />
        <span className="note-main">
          {open ? (
            <button type="button" className="note-line save-title opens" title={sound ? 'Open its video' : 'Open video'} onClick={open}>
              <strong>{n.target.title}</strong>
            </button>
          ) : (
            <span className="note-line save-title">
              <strong>{n.target.title}</strong>
            </span>
          )}
          <span className={clsx('save-state', n.stage === 'failed' && 'failed')}>{stateText(n)}</span>
          {(file || !running) && (
            <span className="note-meta">
              {file && <span className="save-file">{file}</span>}
              {where && <> · {where}</>}
              {!running && (file ? <> · {timeAgo(n.end ?? n.at)}</> : timeAgo(n.end ?? n.at))}
            </span>
          )}
          {running && (far || n.cancellable) && (
            <span className="save-foot">
              <span className="note-meta tabular">{far}</span>
              {n.cancellable && (
                <button type="button" className="link-btn save-cancel" onClick={() => cancelSave(n.id)}>
                  Cancel
                </button>
              )}
            </span>
          )}
          {!running && (
            <span className="save-actions">
              {(n.stage === 'failed' || n.stage === 'cancelled' || (handedOver(n) && (!short || n.cut))) && (
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    dismissSave(n.id);
                    saveAgain(n.target);
                  }}
                >
                  {handedOver(n) ? 'Download again' : 'Try again'}
                </button>
              )}
              {open && !short && (
                <button type="button" className="link-btn" onClick={open}>
                  {sound ? 'Open its video' : 'Open video'}
                </button>
              )}
            </span>
          )}
        </span>
        {!running && (
          <IconButton className="save-dismiss" size="sm" label="Remove from the list" onClick={() => dismissSave(n.id)}>
            <X />
          </IconButton>
        )}
      </div>
    </li>
  );
}

/**
 * The saves, newest first; nothing when there are none. Seeing them here clears the bell's count.
 * `max` (the list under the bell): the running ones and the newest `max` that ended, short, then a
 * link to the rest on the Notifications page.
 */
export function SaveList({ max }: { max?: number }) {
  const notes = useSaveNotes((s) => s.notes);
  // The ones that ended unseen stay marked while the page is open.
  const [fresh] = useState(() => new Set(notes.filter((x) => !x.seen && !isRunning(x)).map((x) => x.id)));
  // The page and the list under the bell can both be there (a page kept under a video).
  const head = useId();
  useEffect(() => {
    markSavesSeen();
  }, [notes]);
  if (!notes.length) return null;
  const ended = notes.filter((x) => !isRunning(x));
  const kept = max == null ? null : new Set(ended.slice(0, max));
  const shown = kept ? notes.filter((x) => isRunning(x) || kept.has(x)) : notes;
  const more = notes.length - shown.length;
  return (
    <section className="note-section save-section" aria-labelledby={head}>
      <div className="save-head">
        <h3 className="day-head" id={head}>
          Downloads
        </h3>
        {ended.length > 0 && (
          <button type="button" className="link-btn" onClick={clearSaves}>
            Clear
          </button>
        )}
      </div>
      <ul className="note-list">
        {shown.map((n) => (
          <SaveRow key={n.id} n={n} fresh={fresh.has(n.id)} short={kept != null} />
        ))}
      </ul>
      {more > 0 && (
        <button type="button" className="link-btn save-more" onClick={() => navigate('/notifications')}>
          {more === 1 ? '1 more download' : `${more} more downloads`}
        </button>
      )}
    </section>
  );
}
