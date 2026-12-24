import { useQueryClient } from '@tanstack/react-query';
import { Clock, FolderPlus, History, ListVideo, Search, Trash2, X } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { create } from 'zustand';
import { HiddenNote } from '../components/HiddenNote';
import { useVisible, VideoCard } from '../components/VideoCard';
import { Banner, Button, EmptyState, Field, IconButton, Modal, Segmented, Skeleton } from '../components/ui';
import { duration } from '../lib/format';
import { Ago } from '../components/Ago';
import { useChecked } from '../lib/gone';
import { useHiddenKeys } from '../lib/hidden';
import { isHiddenName } from '../lib/hiddenNames.ts';
import { qk, useHistory, usePlaylistSummary, useSavedLists, useSavedPlaylists } from '../lib/queries';
import { Link, navigate, playlistPath, setQuery, useRoute } from '../lib/router';
import { createList, deleteList, playlistCardTitle, removeHistory, takeFromHistory, takeFromList, WATCH_LATER, type SavedList } from '../lib/service';
import { confirmDialog, toast, useSettings } from '../lib/store';
import { refetchShown, usePullRefresh } from '../lib/touchGestures';
import type { SavedPlaylist } from '../lib/types';
import { useFind } from '../lib/useFind';
import { watchedShare } from '../lib/watched.ts';
import '../styles/playlist.css';

// ---------------------------------------------------------------- removing, with Undo

/** What was taken out leaves the page at once, before the list behind it has been read again. */
const useLeaving = create<{ keys: string[] }>(() => ({ keys: [] }));

/**
 * `take` takes it out right away, so it is gone also when Q-Tube is closed now, and answers with how
 * to put it back: that is Undo. `changed` has the page read the list again.
 */
function removeWithUndo(key: string, title: string, message: string, take: () => Promise<() => Promise<void>>, changed: () => Promise<unknown>): void {
  const forget = () => useLeaving.setState((s) => ({ keys: s.keys.filter((k) => k !== key) }));
  useLeaving.setState((s) => ({ keys: [...s.keys.filter((k) => k !== key), key] }));
  const taken = take();
  const done = taken
    .then(changed)
    .catch((e: unknown) => toast.fail('Could not remove it', e))
    .finally(forget);
  toast.info(title, message, {
    label: 'Undo',
    onClick: () => {
      void done
        .then(() => taken.then((back) => back(), () => undefined))
        .then(changed)
        .catch((e: unknown) => toast.fail('Could not put it back', e));
    },
  });
}

const historyKey = (h: { name: string; metadataId: string }) => `history|${h.name}/${h.metadataId}`;
const savedKey = (listId: string, v: { name: string; metadataId: string }) => `saved|${listId}|${v.name}/${v.metadataId}`;
const savedPlaylistKey = (p: SavedPlaylist) => `savedpl|${p.listId}|${p.name}/${p.identifier}`;

/** A saved playlist: its picture and count (read once it is near the screen), title and channel. */
function SavedPlaylistTile({ p }: { p: SavedPlaylist }) {
  const qc = useQueryClient();
  const [ref, visible] = useVisible<HTMLDivElement>('300px');
  // Saved entries do not know when the playlist last changed: its card is read again once a day.
  const [day] = useState(() => Math.floor(Date.now() / 86_400_000));
  const card = { name: p.name, identifier: p.identifier, title: p.title, created: p.created ?? p.addedAt, updated: day, count: null, titleGuessed: true };
  const sum = usePlaylistSummary(card, visible);
  const title = playlistCardTitle(card, sum.data);
  const s = sum.data;
  return (
    <div ref={ref} className="shelf-item removable svp-tile">
      <Link to={playlistPath(p.name, p.identifier)} className="vcard svp-card">
        <div className="vthumb svp-thumb">
          {s?.image ? (
            <>
              <img src={s.image} alt="" className="svp-fill" aria-hidden="true" draggable={false} />
              <img src={s.image} alt="" className="svp-img" draggable={false} />
            </>
          ) : (
            <div className="fallback">{sum.isLoading ? <Skeleton h="100%" r={0} style={{ position: 'absolute', inset: 0 }} /> : <ListVideo />}</div>
          )}
          <span className="svp-count">
            <ListVideo /> {s?.removed ? 'Removed' : s ? `${s.count} video${s.count === 1 ? '' : 's'}` : 'Playlist'}
          </span>
        </div>
        <div className="vmeta">
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="vtitle clamp-2" title={title}>
              {title}
            </div>
            <div className="vsub">
              <span className="truncate">{p.name}</span>
              {s?.totalSec ? <span className="dot">{duration(s.totalSec)}</span> : null}
            </div>
          </div>
        </div>
      </Link>
      <IconButton
        label="Remove from Saved"
        size="sm"
        className="remove-btn"
        onClick={() =>
          removeWithUndo(
            savedPlaylistKey(p),
            'Playlist removed from Saved',
            title,
            () => takeFromList(p.listId, { name: p.name, id: p.identifier, playlist: true }),
            () => qc.invalidateQueries({ queryKey: qk.lists })
          )
        }
      >
        <X />
      </IconButton>
    </div>
  );
}

/** The playlists saved in a list, as one row (the original app saves playlists into lists too). */
function SavedPlaylistsRow({ items }: { items: SavedPlaylist[] }) {
  if (!items.length) return null;
  return (
    <section className="shelf svp" aria-labelledby="saved-playlists">
      <div className="shelf-head">
        <ListVideo />
        <h2 id="saved-playlists">Playlists</h2>
        <span className="faint tabular">{items.length}</span>
      </div>
      <div className="shelf-track">
        {items.map((p) => (
          <SavedPlaylistTile key={savedPlaylistKey(p)} p={p} />
        ))}
      </div>
    </section>
  );
}

function dayLabel(t: number): string {
  const d = new Date(t);
  const today = new Date();
  const y = new Date(Date.now() - 86400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  if (Date.now() - t < 7 * 86400_000) return d.toLocaleDateString('en', { weekday: 'long' });
  return d.toLocaleDateString('en', { day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

/** The cards of a list kept on this device asked about (deleted by their publishers since?) before it shows. */
const FIRST_SCREEN = 12;

export function HistoryPage() {
  const qc = useQueryClient();
  const { data, isLoading: reading } = useHistory();
  usePullRefresh(() => refetchShown('history'));
  const pending = useLeaving((s) => s.keys);
  const { text: filter, setText: setFilter } = useFind();
  const hide = useHiddenKeys();
  const hiddenCount = useMemo(() => (data ?? []).filter((h) => isHiddenName(hide, h.name)).length, [data, hide]);
  // The newest ones shown are asked about (deleted by their publishers since?) before the list shows.
  const newest = useMemo(() => (data ? data.filter((h) => !isHiddenName(hide, h.name)).sort((a, b) => b.watchedAt - a.watchedAt) : undefined), [data, hide]);
  const checked = useChecked(newest, FIRST_SCREEN);
  const isLoading = reading || (Boolean(newest?.length) && !checked);
  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const items = (data ?? []).filter((h) => !pending.includes(historyKey(h)) && !isHiddenName(hide, h.name) && (!f || h.title.toLowerCase().includes(f) || h.name.toLowerCase().includes(f))).sort((a, b) => b.watchedAt - a.watchedAt);
    const out: { label: string; items: typeof items }[] = [];
    for (const h of items) {
      const label = dayLabel(h.watchedAt);
      const g = out[out.length - 1];
      if (g?.label === label) g.items.push(h);
      else out.push({ label, items: [h] });
    }
    return out;
  }, [data, filter, pending, hide]);
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.history });
  const keep = useSettings((s) => s.keepHistory);
  return (
    <>
      <div className="page-head">
        <div className="titles">
          <h1>History</h1>
          <p>Videos you watched, with where you stopped. Kept on this device only.</p>
        </div>
        {Boolean(data?.length) && (
          <Button
            variant="ghost"
            icon={<Trash2 />}
            onClick={async () => {
              const r = await confirmDialog({ title: 'Clear your watch history?', body: 'Resume points are removed too. This cannot be undone.', confirmLabel: 'Clear history', tone: 'danger' });
              if (!r.ok) return;
              await removeHistory('all');
              refresh();
            }}
          >
            Clear all
          </Button>
        )}
      </div>
      {Boolean(data?.length) && (
        <div className="toolbar">
          <div className="input-wrap">
            <Search />
            <input className="input" placeholder="Search your history…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
        </div>
      )}
      {!keep && (
        <div className="history-paused mb-24">
          <Banner
            tone="info"
            action={
              <Button size="sm" onClick={() => useSettings.getState().update({ keepHistory: true })}>
                Turn on
              </Button>
            }
          >
            <b>History is paused.</b> Videos you watch are not added, and Q-Tube does not remember where you stopped.
          </Banner>
        </div>
      )}
      <HiddenNote n={hiddenCount} what={hiddenCount === 1 ? 'video' : 'videos'} />
      {isLoading ? (
        <Skeleton h={200} />
      ) : !groups.length ? (
        <EmptyState icon={<History />} title={filter ? 'Nothing in your history matches' : 'Nothing watched yet'}>
          {filter ? undefined : 'Videos you play show up here, so you can pick up where you left off.'}
        </EmptyState>
      ) : (
        groups.map((g) => (
          <section key={g.label} className="mb-24">
            <h3 className="day-head">{g.label}</h3>
            <div className="video-grid">
              {g.items.map((h) => (
                <div key={`${h.name}/${h.metadataId}`} className="removable">
                  <VideoCard v={{ ...h, created: null }} progress={watchedShare(h.position, h.duration) ?? 0} check />
                  <IconButton
                    label="Remove from history"
                    size="sm"
                    className="remove-btn"
                    onClick={() =>
                      removeWithUndo(
                        historyKey(h),
                        'Removed from history',
                        h.title,
                        () => takeFromHistory(h),
                        () => qc.invalidateQueries({ queryKey: qk.history })
                      )
                    }
                  >
                    <X />
                  </IconButton>
                </div>
              ))}
            </div>
          </section>
        ))
      )}
    </>
  );
}

/** Name a new saved list (an in-app dialog: window.prompt does nothing in Hub and looks foreign in GO). */
function NewListDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => Promise<void> }) {
  const formId = useId();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const name = title.trim();
  const submit = async () => {
    if (!name || busy) return;
    setBusy(true);
    try {
      await onCreated(await createList(name));
    } catch (e) {
      toast.fail('Could not create the list', e);
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title="New list"
      icon={<FolderPlus />}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={busy} disabled={!name}>
            Create list
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Name of the list">
          <input className="input" autoFocus maxLength={60} enterKeyHint="done" autoComplete="off" placeholder="For example: Cooking" value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

export function SavedPage() {
  const qc = useQueryClient();
  const { query } = useRoute();
  const { data: lists, isLoading: reading } = useSavedLists();
  usePullRefresh(() => refetchShown('lists'));
  const playlists = useSavedPlaylists();
  const pending = useLeaving((s) => s.keys);
  const [creating, setCreating] = useState(false);
  const listId = query.get('list') || WATCH_LATER;
  const list = lists?.find((l) => l.id === listId) ?? lists?.[0];
  const hide = useHiddenKeys();
  const videosOf = (l: SavedList) => l.videos.filter((v) => !pending.includes(savedKey(l.id, v)) && !isHiddenName(hide, v.name));
  const videos = list ? videosOf(list) : [];
  const checked = useChecked(lists ? videos : undefined, FIRST_SCREEN);
  const isLoading = reading || (videos.length > 0 && !checked);
  const playlistsOf = (id: string) => (playlists.data ?? []).filter((p) => p.listId === id && !pending.includes(savedPlaylistKey(p)) && !isHiddenName(hide, p.name));
  const savedPls = list ? playlistsOf(list.id) : [];
  // Kept in the list, left out here: from channels you hid.
  const hiddenCount = list ? list.videos.filter((v) => isHiddenName(hide, v.name)).length + (playlists.data ?? []).filter((p) => p.listId === list.id && isHiddenName(hide, p.name)).length : 0;
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.lists });
  return (
    <>
      <div className="page-head">
        <div className="titles">
          <h1>Saved</h1>
          <p>Watch later and your own lists. Kept on this device only.</p>
        </div>
        <Button icon={<FolderPlus />} onClick={() => setCreating(true)}>
          New list
        </Button>
      </div>
      {creating && (
        <NewListDialog
          onClose={() => setCreating(false)}
          onCreated={async (id) => {
            await qc.invalidateQueries({ queryKey: qk.lists });
            setQuery({ list: id });
            setCreating(false);
          }}
        />
      )}
      {isLoading ? (
        <Skeleton h={200} />
      ) : (
        <>
          {lists && lists.length > 1 && (
            <div className="toolbar">
              <Segmented
                value={list?.id ?? WATCH_LATER}
                onChange={(v) => setQuery({ list: v === WATCH_LATER ? null : v })}
                options={lists.map((l) => ({ value: l.id, label: `${l.title} · ${videosOf(l).length + playlistsOf(l.id).length}`, icon: l.id === WATCH_LATER ? <Clock /> : <ListVideo /> }))}
              />
              <span className="grow" />
              {list && list.id !== WATCH_LATER && (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Trash2 />}
                  onClick={async () => {
                    const r = await confirmDialog({ title: `Delete the list “${list.title}”?`, confirmLabel: 'Delete list', tone: 'danger' });
                    if (!r.ok) return;
                    await deleteList(list.id);
                    refresh();
                    setQuery({ list: null });
                  }}
                >
                  Delete list
                </Button>
              )}
            </div>
          )}
          <HiddenNote n={hiddenCount} what={hiddenCount === 1 ? 'item' : 'items'} />
          <SavedPlaylistsRow items={savedPls} />
          {!list || !videos.length ? (
            !savedPls.length && (
              <EmptyState icon={<Clock />} title="Nothing saved here yet">
                Press the clock on any thumbnail, or Save under a video, to keep it for later.
              </EmptyState>
            )
          ) : (
            <div className="video-grid">
              {videos.map((v) => (
                <div key={`${v.name}/${v.metadataId}`} className="removable">
                  <VideoCard v={{ ...v, created: null }} check />
                  <div className="faint saved-at">
                    Saved <Ago at={v.addedAt ?? null} />
                  </div>
                  <IconButton
                    label={list.id === WATCH_LATER ? 'Remove from Watch later' : 'Remove from this list'}
                    size="sm"
                    className="remove-btn"
                    onClick={() => {
                      const id = list.id;
                      removeWithUndo(
                        savedKey(id, v),
                        id === WATCH_LATER ? 'Removed from Watch later' : `Removed from “${list.title}”`,
                        v.title,
                        () => takeFromList(id, { name: v.name, id: v.metadataId }),
                        () => qc.invalidateQueries({ queryKey: qk.lists })
                      );
                    }}
                  >
                    <X />
                  </IconButton>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      <div className="row mt-24">
        <Button variant="ghost" icon={<History />} onClick={() => navigate('/history')}>
          Open your history
        </Button>
      </div>
    </>
  );
}
