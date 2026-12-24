// The playlist editor: make a playlist or change one of yours, in Q-Tube's playlist format, published
// under the playlist's own name. Opened through openStudio({ kind: 'playlist', … }); loaded on demand.
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, ChevronsUp, GripVertical, ImagePlus, ListPlus, ListVideo, MoreHorizontal, PenLine, Plus, Trash2, Wand2, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { HOST } from '../../lib/core';
import { sameFiling, type Filed } from '../../lib/genres';
import { useIsGone } from '../../lib/gone';
import { qort } from '../../lib/format';
import { scrollMotion } from '../../lib/motion';
import { TITLE_MAX, unitFee } from '../../lib/publishVideo';
import { deletePlaylistFlow, playlistChanged, useActiveName, useCard, useRecentNames, useSession } from '../../lib/queries';
import { navigate, playlistPath } from '../../lib/router';
import { inPlaylistOrder, isMine, loadMeta, noNameText, playlistSource, prettyTitle, publishPlaylist, titleHint } from '../../lib/service';
import { confirmDialog, errorText, isHubDecline, toast } from '../../lib/store';
import type { PlaylistSource } from '../../lib/types';
import { GenreField } from '../GenreField';
import { LikeCount } from '../LikeCount';
import { NameSwitch } from '../NameSwitch';
import { imageToCover } from '../publish/media';
import { MentionBox } from '../MentionBox';
import { Avatar, Banner, Button, IconButton, Menu, MenuItem, Modal, Skeleton } from '../ui';
import { Thumb, useVisible } from '../VideoCard';
import { AddVideos, type PickedVideo } from './AddVideos';
import { usePlaylistBusy } from './changes';
import { buildBody, entriesOf, ENTRY_TITLE_MAX, fieldsOf, newEntry, newPlaylistIds, newTitles, preparePublish, resolveCodes, tidiedTitles, videosOf, type DraftEntry, type PlaylistFields } from './playlistDoc';
import '../../styles/playlist.css';

export interface PlaylistEditorProps {
  mode: 'new' | 'edit';
  /** New: the name to publish as (when it is yours). Edit: the playlist's owner. */
  name?: string;
  /** Edit: the playlist. */
  identifier?: string;
  /** New: the first video of the list. */
  addVideo?: { name: string; metadataId: string };
  onClose(): void;
}

const DESCRIPTION_MAX = 5000;
type Cover = 'keep' | 'first' | 'custom';

function useUnitFee() {
  return useQuery({ queryKey: ['unit-fee'], queryFn: unitFee, staleTime: 30 * 60_000 }).data ?? 0.01;
}

export default function PlaylistEditor(props: PlaylistEditorProps) {
  return props.mode === 'edit' ? <EditLoader {...props} /> : <NewPlaylist {...props} />;
}

function NewPlaylist({ name, addVideo, onClose }: PlaylistEditorProps) {
  const session = useSession();
  const active = useActiveName();
  const preset = name ? session?.names.find((n) => n.toLowerCase() === name.toLowerCase()) : undefined;
  const owner = preset ?? active;
  if (!session || !owner)
    return (
      <Modal open onClose={onClose} title="New playlist" icon={<ListPlus />} footer={<Button onClick={onClose}>Close</Button>}>
        <Banner tone="info">{session ? noNameText(`Publishing a playlist needs a Qortal name. Register one in ${HOST}, then come back.`) : `Sign in with ${HOST} to make a playlist.`}</Banner>
      </Modal>
    );
  return <EditorForm source={null} owner={owner} addVideo={addVideo} onClose={onClose} />;
}

function EditLoader({ name = '', identifier = '', onClose }: PlaylistEditorProps) {
  // Read after a change to it from "Save to…" that is still being published, so saving here keeps that change. Read once: the form keeps what it started from.
  const src = useQuery({ queryKey: ['playlist-source', name, identifier], queryFn: () => inPlaylistOrder(name, identifier, () => playlistSource(name, identifier)), staleTime: Infinity, gcTime: 0, retry: 1, enabled: Boolean(name && identifier) });
  const waiting = usePlaylistBusy({ name, identifier });
  if (src.data && !src.data.removed && src.data.doc) return <EditorForm source={src.data} owner={src.data.row?.name ?? src.data.name} onClose={onClose} />;
  return (
    <Modal open onClose={onClose} title="Edit playlist" icon={<PenLine />} wide footer={<Button onClick={onClose}>Close</Button>}>
      {src.isLoading ? (
        <div className="col gap-12" aria-busy="true">
          {waiting && <p className="faint ple-note">The playlist opens once the change you made in “Save to…” is published.</p>}
          <Skeleton h={40} r={10} />
          <Skeleton h={90} r={10} />
          <Skeleton h={220} r={12} />
        </div>
      ) : (
        <Banner tone={src.data?.removed ? 'info' : 'danger'}>{src.data?.removed ? 'This playlist was removed.' : src.error ? errorText(src.error) : 'This playlist could not be read.'}</Banner>
      )}
    </Modal>
  );
}

function EditorForm({ source, owner: initialOwner, addVideo, onClose }: { source: PlaylistSource | null; owner: string; addVideo?: { name: string; metadataId: string }; onClose(): void }) {
  const ids = useId();
  const editing = Boolean(source);
  const session = useSession();
  const recent = useRecentNames();
  const fee = useUnitFee();
  const loaded = useMemo<PlaylistFields | null>(() => (source ? fieldsOf(source) : null), [source]);
  const [initial] = useState(() => ({
    entries: source ? entriesOf(source.doc) : addVideo ? [newEntry(addVideo)] : [],
  }));
  const [owner, setOwner] = useState(initialOwner);
  const [title, setTitle] = useState(loaded?.title ?? '');
  const [description, setDescription] = useState(loaded?.description ?? '');
  const [cover, setCover] = useState<Cover>(editing ? 'keep' : 'first');
  const [custom, setCustom] = useState<string | null>(null);
  // What it is, once chosen here.
  const [filed, setFiled] = useState<Filed | null>(null);
  const [entries, setEntries] = useState<DraftEntry[]>(initial.entries);
  const [adding, setAdding] = useState(!editing && !addVideo);
  const [busy, setBusy] = useState<null | 'save' | 'delete'>(null);
  const [error, setError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [newIds, setNewIds] = useState<{ identifier: string; commentsId: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  // Why it was not saved stands at the foot of the form: out of sight on a phone, or under a long list.
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'nearest', behavior: scrollMotion() });
  }, [error]);

  const first = entries[0] ?? null;
  const firstCard = useCard(first?.name ?? '', first?.metadataId ?? '', Boolean(first) && !editing);
  // A new playlist takes the first video's categories until others are chosen.
  const shown: Filed = filed ?? loaded ?? firstCard.data ?? {};
  const filing: Filed = { category: shown.category, subcategory: shown.subcategory, genres: shown.genres };
  const own = session != null && isMine(owner);

  const titleError = showErrors && !title.trim() ? 'Give the playlist a title.' : null;
  const listError = showErrors && !entries.length ? 'Add at least one video.' : null;
  const categoryError = showErrors && filing.category == null && !editing ? 'Choose a category.' : null;
  const dirty =
    entries !== initial.entries ||
    title !== (loaded?.title ?? '') ||
    description !== (loaded?.description ?? '') ||
    cover !== (editing ? 'keep' : 'first') ||
    (filed != null && !sameFiling(filed, loaded ?? {}));

  const has = (v: { name: string; metadataId: string }) => entries.some((e) => e.name.toLowerCase() === v.name.toLowerCase() && e.metadataId === v.metadataId);
  const add = (v: PickedVideo) => {
    if (has(v)) return;
    setEntries((list) => [...list, newEntry(v)]);
  };
  const move = (from: number, to: number) =>
    setEntries((list) => {
      if (to < 0 || to >= list.length || from === to) return list;
      const next = [...list];
      const [e] = next.splice(from, 1);
      next.splice(to, 0, e);
      return next;
    });
  const remove = (key: string) => setEntries((list) => list.filter((e) => e.key !== key));
  const rename = (key: string, t: string) => setEntries((list) => list.map((e) => (e.key === key ? { ...e, rename: t } : e)));
  // "Tidy titles" reads the titles the playlist does not have; the list waits for it.
  const [tidying, setTidying] = useState(false);
  const tidyStop = useRef<AbortController | null>(null);
  useEffect(() => () => tidyStop.current?.abort(), []);
  const tidy = async () => {
    const stop = new AbortController();
    tidyStop.current = stop;
    setTidying(true);
    try {
      const { titles, unread } = await tidiedTitles(entries, stop.signal);
      if (titles) setEntries((list) => list.map((e) => (titles.has(e.key) ? { ...e, rename: titles.get(e.key) } : e)));
      else if (!unread) toast.info('Nothing to tidy', 'The titles do not all start with the same words.');
      if (unread) toast.info(unread === 1 ? 'One title could not be read' : `${unread} titles could not be read`, titles ? 'The others are tidied.' : 'Nothing was changed. Try again in a moment.');
    } catch {
      // Stopped: the editor was closed.
    } finally {
      setTidying(false);
    }
  };

  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    try {
      setCustom(await imageToCover(file));
      setCover('custom');
    } catch (e) {
      toast.fail('Could not use that picture', e);
    }
  };

  const save = async () => {
    setShowErrors(true);
    setError(null);
    if (!title.trim()) {
      titleRef.current?.focus();
      return;
    }
    if (!entries.length || (!editing && filing.category == null) || !own || tidying) return;
    setBusy('save');
    try {
      const firstPoster = cover === 'first' && first ? ((await loadMeta(first.name, first.metadataId).catch(() => null))?.poster ?? null) : null;
      const image = cover === 'keep' ? (loaded?.image ?? null) : cover === 'custom' ? custom : firstPoster;
      const fields: PlaylistFields = { title, description, image, ...filing };
      const codes = await resolveCodes(entries);
      const videos = videosOf(entries, codes, await newTitles(entries));
      const target = source ? { identifier: source.identifier, commentsId: undefined } : (newIds ?? newPlaylistIds(title));
      if (!source) setNewIds(target as { identifier: string; commentsId: string });
      const body = buildBody({ doc: source?.doc ?? null, loaded, fields, videos, commentsId: target.commentsId });
      const r = await preparePublish({ name: owner, identifier: target.identifier, title, body, fallback: loaded ?? undefined, newPicture: cover !== 'keep' });
      await inPlaylistOrder(owner, target.identifier, () => publishPlaylist(r));
      playlistChanged(owner, target.identifier);
      toast.success(editing ? 'Playlist saved' : 'Playlist published', 'Others see it within a minute or so.', { label: 'Open', onClick: () => navigate(playlistPath(owner, target.identifier)) });
      onClose();
    } catch (e) {
      if (!isHubDecline(e)) setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  /** Escape, × and Cancel: ask first when something was changed (the dialog itself only guards clicks beside it). */
  const asking = useRef(false);
  const leave = async () => {
    if (busy || asking.current) return;
    if (dirty) {
      asking.current = true;
      const r = await confirmDialog({
        title: editing ? 'Discard your changes?' : 'Discard this playlist?',
        body: editing ? 'The playlist stays as it was published.' : 'It has not been published.',
        confirmLabel: 'Discard',
        tone: 'danger',
      });
      asking.current = false;
      if (!r.ok) return;
    }
    onClose();
  };

  const del = async () => {
    if (!source) return;
    setBusy('delete');
    const done = await deletePlaylistFlow({ name: owner, identifier: source.identifier, title: title || loaded?.title });
    setBusy(null);
    if (done) onClose();
  };

  return (
    <Modal
      open
      onClose={() => void leave()}
      dirty={dirty || Boolean(busy)}
      wide
      title={editing ? 'Edit playlist' : 'New playlist'}
      icon={editing ? <PenLine /> : <ListPlus />}
      footer={
        <>
          {editing && (
            <Button variant="ghost" icon={<Trash2 />} className="ple-delete" disabled={Boolean(busy) || !own} loading={busy === 'delete'} onClick={() => void del()}>
              Delete
            </Button>
          )}
          <span className="grow" />
          <Button variant="ghost" onClick={() => void leave()} disabled={Boolean(busy)}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy === 'save'} disabled={Boolean(busy) || tidying || !own || (editing && !dirty)} onClick={() => void save()} aria-label={busy === 'save' ? 'Publishing the playlist' : undefined}>
            {editing ? 'Save' : 'Publish'} · {qort(fee, 2)}
          </Button>
        </>
      }
    >
      <div className="ple">
        <div className="ple-who">
          {editing ? (
            <>
              <Avatar name={owner} size={32} />
              <span className="faint">
                Editing as <b>{owner}</b>
              </span>
            </>
          ) : (
            <>
              <span className="faint">Publish as</span>
              <NameSwitch value={owner} onChange={setOwner} names={session?.names ?? []} primary={session?.primaryName ?? null} recent={recent} heading="Publish as" disabled={Boolean(busy)} footnote="This playlist is published under the name you pick." />
            </>
          )}
        </div>
        {!own && <Banner tone="warning">“{owner}” is not one of your names, so you cannot change this playlist.</Banner>}

        <div className="field">
          <label htmlFor={`${ids}-title`}>Title</label>
          <input
            ref={titleRef}
            id={`${ids}-title`}
            className={clsx('input', titleError && 'invalid')}
            value={title}
            maxLength={TITLE_MAX}
            placeholder="For example: Best of 2025"
            aria-invalid={Boolean(titleError)}
            disabled={Boolean(busy)}
            onChange={(e) => setTitle(e.target.value.replace(/[\r\n]+/g, ''))}
          />
          <div className="hint row" style={{ justifyContent: 'space-between', gap: 12 }}>
            <span style={titleError ? { color: 'var(--danger)' } : undefined}>{titleError ?? 'Search results show the first 50 characters.'}</span>
            <span className="tabular" style={{ flex: 'none' }}>
              {title.length}/{TITLE_MAX}
            </span>
          </div>
        </div>

        <div className="field">
          <label htmlFor={`${ids}-desc`}>
            Description <span className="faint">optional</span>
          </label>
          <MentionBox id={`${ids}-desc`} rows={3} maxLength={DESCRIPTION_MAX} value={description} disabled={Boolean(busy)} placeholder="What is this playlist about?" onText={setDescription} />
        </div>

        <div className="ple-row2">
          <div className="field">
            <span className="ple-label" id={`${ids}-cover`}>
              Picture
            </span>
            <div className="ple-cover" role="radiogroup" aria-labelledby={`${ids}-cover`}>
              <div className="ple-cover-preview">
                {cover === 'keep' && loaded?.image ? (
                  <img src={loaded.image} alt="" />
                ) : cover === 'custom' && custom ? (
                  <img src={custom} alt="" />
                ) : cover === 'first' && first ? (
                  <Thumb name={first.name} metadataId={first.metadataId} visible hoverable={false} />
                ) : (
                  <div className="ple-cover-none">
                    <ListVideo />
                  </div>
                )}
              </div>
              <div className="col gap-4 ple-cover-choices">
                {editing && (
                  <label className="ple-radio">
                    <input type="radio" name={`${ids}-cover`} checked={cover === 'keep'} onChange={() => setCover('keep')} disabled={Boolean(busy)} />
                    {loaded?.image ? 'Current picture' : 'No picture (cards show the first video’s)'}
                  </label>
                )}
                <label className="ple-radio">
                  <input type="radio" name={`${ids}-cover`} checked={cover === 'first'} onChange={() => setCover('first')} disabled={Boolean(busy) || !first} />
                  First video’s thumbnail
                </label>
                <label className="ple-radio">
                  <input type="radio" name={`${ids}-cover`} checked={cover === 'custom'} onChange={() => (custom ? setCover('custom') : fileRef.current?.click())} disabled={Boolean(busy)} />
                  Your own picture
                </label>
                <Button size="sm" variant="ghost" icon={<ImagePlus />} onClick={() => fileRef.current?.click()} disabled={Boolean(busy)}>
                  Choose image
                </Button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    void pickImage(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>
          </div>
          <div className="col gap-8">
            <div className="field">
              <label htmlFor={`${ids}-cat`}>Categories</label>
              <GenreField id={`${ids}-cat`} value={filing} kinds invalid={Boolean(categoryError)} disabled={Boolean(busy)} onChange={setFiled} />
              {categoryError && <div className="hint" style={{ color: 'var(--danger)' }}>{categoryError}</div>}
            </div>
          </div>
        </div>

        <section className="ple-videos" aria-labelledby={`${ids}-videos`}>
          <div className="ple-videos-head">
            <h3 id={`${ids}-videos`}>
              Videos <span className="faint tabular">{entries.length}</span>
            </h3>
            <span className="grow" />
            {entries.length > 1 && (
              <Button size="sm" variant="ghost" icon={<Wand2 />} onClick={() => void tidy()} loading={tidying} disabled={Boolean(busy) || tidying} data-tip="Remove the words every title starts with">
                {tidying ? 'Reading the titles…' : 'Tidy titles'}
              </Button>
            )}
            <Button size="sm" icon={adding ? <X /> : <Plus />} onClick={() => setAdding((a) => !a)} aria-expanded={adding} disabled={Boolean(busy)}>
              {adding ? 'Done adding' : 'Add videos'}
            </Button>
          </div>
          {adding && <AddVideos owner={owner} has={has} onAdd={add} />}
          {listError && <Banner tone="warning">{listError}</Banner>}
          {entries.length > 0 ? (
            <EntryList entries={entries} setEntries={setEntries} onMove={move} onRemove={remove} onRename={rename} disabled={Boolean(busy) || tidying} />
          ) : (
            !adding && <p className="faint ple-empty">No videos yet. Press Add videos.</p>
          )}
        </section>
        {error && (
          <div ref={errorRef} className="ple-error" role="alert">
            <Banner tone="danger">{error}</Banner>
          </div>
        )}
        <p className="faint ple-note">Saving publishes the whole playlist again under {owner} (one small fee). Videos are not copied: the playlist lists them.</p>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- the list

function EntryList({ entries, setEntries, onMove, onRemove, onRename, disabled }: { entries: DraftEntry[]; setEntries: React.Dispatch<React.SetStateAction<DraftEntry[]>>; onMove(from: number, to: number): void; onRemove(key: string): void; onRename(key: string, t: string): void; disabled: boolean }) {
  const listRef = useRef<HTMLOListElement>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRef.current?.(), []);

  /** Pointer drag on the grip: the row follows the pointer; the list scrolls near its edges. */
  const startDrag = (key: string, ev: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    ev.preventDefault();
    const id = ev.pointerId;
    setDragKey(key);
    const onMove = (pe: PointerEvent) => {
      if (pe.pointerId !== id) return;
      const list = listRef.current;
      if (!list) return;
      const rows = Array.from(list.querySelectorAll<HTMLElement>(':scope > li[data-key]'));
      if (!rows.length) return;
      const y = pe.clientY;
      let over = rows.findIndex((r) => {
        const b = r.getBoundingClientRect();
        return y >= b.top && y < b.bottom;
      });
      if (over < 0) over = y < rows[0].getBoundingClientRect().top ? 0 : rows.length - 1;
      setEntries((l) => {
        const from = l.findIndex((x) => x.key === key);
        if (from < 0 || from === over) return l;
        const next = [...l];
        const [e] = next.splice(from, 1);
        next.splice(over, 0, e);
        return next;
      });
      const scroller = list.closest('.modal-body');
      if (scroller) {
        const b = scroller.getBoundingClientRect();
        if (y < b.top + 48) scroller.scrollTop -= 14;
        else if (y > b.bottom - 48) scroller.scrollTop += 14;
      }
    };
    const stop = (pe?: PointerEvent) => {
      if (pe && pe.pointerId !== id) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      stopRef.current = null;
      setDragKey(null);
    };
    // On the window, not the grip: moving the row takes the grip out of the page and back, which ends a pointer capture.
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    stopRef.current = stop;
  };

  return (
    <ol ref={listRef} className={clsx('ple-list', dragKey && 'dragging')} data-no-drag>
      {entries.map((e, i) => (
        <EntryRow key={e.key} e={e} index={i} count={entries.length} dragging={dragKey === e.key} disabled={disabled} onMove={onMove} onRemove={onRemove} onRename={onRename} onGrip={startDrag} />
      ))}
    </ol>
  );
}

function EntryRow({ e, index, count, dragging, disabled, onMove, onRemove, onRename, onGrip }: { e: DraftEntry; index: number; count: number; dragging: boolean; disabled: boolean; onMove(from: number, to: number): void; onRemove(key: string): void; onRename(key: string, t: string): void; onGrip(key: string, ev: ReactPointerEvent<HTMLButtonElement>): void }) {
  const [ref, visible] = useVisible<HTMLLIElement>('300px');
  // No search brought the playlist's videos: each asks whether its publisher deleted it.
  const card = useCard(e.name, e.metadataId, visible, true);
  const [editing, setEditing] = useState<{ from: string; text: string } | null>(null);
  const own = e.rename !== undefined && e.rename.trim() ? e.rename.trim() : e.title;
  const title = own || card.data?.title || titleHint(e.name, e.metadataId) || prettyTitle(e.metadataId);
  const missing = visible && card.isSuccess && !card.data;
  // Deleted by its publisher: it no longer plays or shows in the playlist; here it can be taken out.
  const gone = useIsGone(e.name, e.metadataId);
  const commit = () => {
    if (editing === null) return;
    // Against what it started from: the video's title may have loaded meanwhile.
    const t = editing.text.trim();
    if (t !== editing.from) onRename(e.key, t);
    setEditing(null);
  };
  return (
    <li ref={ref} data-key={e.key} className={clsx('ple-entry', dragging && 'is-dragging', gone && 'is-gone')}>
      <button type="button" className="ple-grip" aria-label={`Drag to move “${title}”`} disabled={disabled} onPointerDown={(ev) => onGrip(e.key, ev)} onKeyDown={(ev) => {
        if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
          ev.preventDefault();
          onMove(index, index + (ev.key === 'ArrowUp' ? -1 : 1));
          requestAnimationFrame(() => (ev.target as HTMLElement).focus());
        }
      }}>
        <GripVertical />
      </button>
      <span className="ple-num tabular">{index + 1}</span>
      <div className="ple-thumb">
        <Thumb name={e.name} metadataId={e.metadataId} durationSec={card.data?.duration} visible={visible} hoverable={false} />
      </div>
      <div className="grow ple-entry-text">
        {editing !== null ? (
          <input
            className="input ple-rename"
            autoFocus
            value={editing.text}
            maxLength={ENTRY_TITLE_MAX}
            aria-label="Title in this playlist"
            onChange={(ev) => setEditing({ from: editing.from, text: ev.target.value })}
            onBlur={commit}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter') {
                ev.preventDefault();
                commit();
              } else if (ev.key === 'Escape') {
                ev.preventDefault();
                ev.stopPropagation();
                setEditing(null);
              }
            }}
          />
        ) : (
          <button type="button" className="ple-entry-title" title="Rename in this playlist" disabled={disabled} onClick={() => setEditing({ from: title, text: title })}>
            <span className="clamp-2">{title}</span>
          </button>
        )}
        <div className="faint truncate">
          {e.name}
          {gone ? <span className="ple-gone"> · deleted by its publisher</span> : missing ? ' · not found on QDN' : ''}
          {!gone && <LikeCount v={{ name: e.name, metadataId: e.metadataId }} sep />}
        </div>
      </div>
      <div className="ple-entry-actions">
        <IconButton label="Move up" size="sm" disabled={disabled || index === 0} onClick={() => onMove(index, index - 1)}>
          <ArrowUp />
        </IconButton>
        <IconButton label="Move down" size="sm" disabled={disabled || index === count - 1} onClick={() => onMove(index, index + 1)}>
          <ArrowDown />
        </IconButton>
        <Menu
          trigger={(open) => (
            <IconButton label="More" size="sm" onClick={open} disabled={disabled}>
              <MoreHorizontal />
            </IconButton>
          )}
        >
          {(close) => (
            <>
              <MenuItem
                icon={<ChevronsUp />}
                onClick={() => {
                  close();
                  onMove(index, 0);
                }}
              >
                Move to top
              </MenuItem>
              <MenuItem
                icon={<PenLine />}
                onClick={() => {
                  close();
                  setEditing({ from: title, text: title });
                }}
              >
                Rename in this playlist
              </MenuItem>
              <MenuItem
                icon={<Trash2 />}
                danger
                onClick={() => {
                  close();
                  onRemove(e.key);
                }}
              >
                Remove from playlist
              </MenuItem>
            </>
          )}
        </Menu>
        <IconButton label="Remove" size="sm" className="ple-remove" disabled={disabled} onClick={() => onRemove(e.key)}>
          <X />
        </IconButton>
      </div>
    </li>
  );
}
