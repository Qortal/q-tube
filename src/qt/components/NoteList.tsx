// The notes in Notifications, for its page and for the short list under the bell: one row per
// note (likes of the same thing are one row), by day, newest first, and what opening one does.
// Both read the same notes and the same lookups, so a row looks and opens the same in either.
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  AtSign,
  Bell,
  Clapperboard,
  ExternalLink,
  ListVideo,
  MessageCircle,
  Reply,
  Settings as SettingsIcon,
  ThumbsUp,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Waiting } from './NoteWait';
import { SaveList } from './SaveList';
import { openWebLink } from './WebLink';
import { Avatar, Banner, Button, EmptyState, Skeleton } from './ui';
import { Thumb, useVisible } from './VideoCard';
import { useRevPoster } from './rev/useRevPoster';
import { plainMentions } from '../lib/appLinks.ts';
import { timeAgo } from '../lib/format';
import {
  anyKindOn,
  checkNow,
  markOpened,
  noteOlderTarget,
  NOTIFY_SETTINGS_PATH,
  tick,
  useNotes,
  useNotify,
} from '../lib/notify';
import {
  groupNotes,
  isGroupedSeries,
  isTorqRevReply,
  isUnread,
  namesTitle,
  noteText,
  noteVerb,
  opensIn,
  qortAmount,
  torqCommentLink,
  torqRevReplyLink,
  untitled,
  whoText,
  type IsMine,
  type Note,
  type NoteGroup,
  type NoteKind,
  type NoteSection,
  type Target,
} from '../lib/notifyRules.ts';
import { useChecked, useIsGone } from '../lib/gone';
import { useCard, useSession } from '../lib/queries';
import { askRevReplies, openRevFeed, revLink } from '../lib/rev';
import { navigate, watchPath } from '../lib/router';
import { noNameText, prettyTitle, signIn, titleHint } from '../lib/service';
import { olderVideo, usePlaylistTitle } from '../lib/statLists';
import { screenTitlePath } from '../lib/subscreen';
import { useSettings } from '../lib/store';

const KIND_ICON: Record<NoteKind, ReactNode> = {
  like: <ThumbsUp />,
  superlike: <Zap />,
  comment: <MessageCircle />,
  reply: <Reply />,
  mention: <AtSign />,
};

/** Adds the comment to open the page at. */
function withC(path: string, focus?: string): string {
  if (!focus) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams({ c: focus })}`;
}

/** Torq's address of what a note is about, when Torq opens it. */
function torqLink(n: Note, on: Target | null): string | null {
  if (on?.type === 'rev' && (n.kind === 'like' || !n.focus))
    return revLink(on.name, on.identifier);
  if (!n.focus) return null;
  // A reply under a Rev: the Rev with its replies, at that one.
  return isTorqRevReply(n.focus)
    ? torqRevReplyLink(n.who, n.focus)
    : torqCommentLink(n.who, n.focus);
}

/**
 * Opens what a note is about (and counts it as read). `before` runs just before something opens:
 * the list under the bell closes then. A note with nothing to open stays where it is.
 */
function open(g: NoteGroup, on: Target | null, showComments: boolean, before?: () => void): void {
  markOpened(g.notes);
  const n = g.notes[0];
  const where = opensIn({ ...n, on });
  if (where === 'torq') {
    const link = torqLink(n, on);
    if (!link) return;
    before?.();
    openWebLink(link);
    return;
  }
  if (!on || !where) return;
  before?.();
  const focus = showComments ? n.focus : undefined;
  if (on.type === 'rev') {
    // A video Rev plays in the Revs, and the other Revs follow it. A comment, reply or mention
    // under it opens its replies at that one (a Rev's replies show whether or not video comments do).
    if (g.kind !== 'like') askRevReplies(on.identifier, n.focus);
    openRevFeed(
      [
        {
          name: on.name,
          identifier: on.identifier,
          created: on.created,
          durationMs: on.durationMs ?? 0,
        },
      ],
      0
    );
  } else if (on.type === 'title')
    navigate(
      withC(
        screenTitlePath({
          service: 'PLAYLIST',
          name: on.name,
          identifier: on.identifier,
        }),
        focus
      )
    );
  else navigate(withC(watchPath(on.name, on.identifier), focus));
}

/** An older comment's video, found when its row is shown. */
function useOlder(prefix: string | undefined, at: number, visible: boolean) {
  return useQuery({
    queryKey: ['notify-older', prefix, at],
    queryFn: async ({ signal }): Promise<Target | null> => {
      const a = await olderVideo(prefix!, at, signal);
      const t: Target | null = a
        ? {
            type: a.service === 'PLAYLIST' ? 'title' : 'video',
            service: a.service,
            name: a.name,
            identifier: a.identifier,
            created: 0,
          }
        : null;
      // So the bell's count leaves the note out too when that video was deleted.
      noteOlderTarget(prefix!, at, t);
      return t;
    },
    enabled: Boolean(prefix) && visible,
    staleTime: Infinity,
    retry: 1,
  });
}

/** A Rev's picture in the tile, once it loads (the clapperboard until then). */
function RevTile({ on, visible }: { on: Target; visible: boolean }) {
  const { src } = useRevPoster(
    {
      name: on.name,
      identifier: on.identifier,
      created: on.created,
      durationMs: on.durationMs ?? 0,
    },
    visible
  );
  return (
    <span className="note-tile is-rev">
      {src ? <img src={src} alt="" decoding="async" /> : <Clapperboard />}
    </span>
  );
}

/** "…?" stays as it is; anything else gets its full stop. */
const sentence = (s: string) => (/[.!?…]["”’)]*$/.test(s) ? s : `${s}.`);

function NoteRow({
  g,
  manyNames,
  unread,
  isMine,
  onOpen,
}: {
  g: NoteGroup;
  manyNames: boolean;
  unread: boolean;
  isMine: IsMine;
  onOpen?: () => void;
}) {
  const [ref, visible] = useVisible<HTMLLIElement>('600px');
  const n = g.notes[0];
  const older = useOlder(n.on ? undefined : n.older, n.at, visible);
  const on = n.on ?? older.data ?? null;
  const finding = !n.on && Boolean(n.older) && older.isPending;
  const video = on?.type === 'video' ? on : null;
  // No search brought the note's video: the card asks whether its publisher deleted it.
  const card = useCard(
    video?.name ?? '',
    video?.identifier ?? '',
    visible && Boolean(video),
    true
  );
  // A series put together in Q-Tube has no title to look up: "a series".
  const grouped = on?.type === 'title' && isGroupedSeries(on);
  const playlist = usePlaylistTitle(
    on?.type === 'title' && !grouped
      ? { service: 'PLAYLIST', name: on.name, identifier: on.identifier }
      : null,
    visible
  );
  const title = video
    ? (card.data?.title ??
      titleHint(video.name, video.identifier) ??
      prettyTitle(video.identifier))
    : on?.type === 'title' && !grouped
      ? playlist
      : null;
  const showComments = useSettings((s) => s.showComments);
  const shown = {
    ...g,
    notes: on === n.on ? g.notes : [{ ...n, on }, ...g.notes.slice(1)],
  };
  const who = [...new Set(g.notes.map((x) => x.who))];
  const where = finding ? null : opensIn({ ...n, on });
  const torq = where === 'torq';
  const said = n.text ? `: ${plainMentions(n.text)}` : '';
  // An older comment's video, found deleted by its publisher: the note is not shown.
  const deleted = useIsGone(on?.name, on?.identifier);
  if (deleted) return null;

  return (
    <li ref={ref} className="note-item">
      <button
        type="button"
        className={clsx(
          'note-row',
          unread && 'unread',
          !where && !finding && 'still'
        )}
        aria-label={`${sentence(`${noteText(shown, title, manyNames ? n.to : null, isMine)}${said}`)}${torq ? ' Opens in Torq.' : ''} ${timeAgo(n.at)}${unread ? '. Unread' : ''}`}
        onClick={() => open(g, on, showComments, onOpen)}
      >
        <span
          className={clsx('note-faces', who.length > 1 && 'two')}
          aria-hidden="true"
        >
          {who.slice(0, 2).map((w) => (
            <Avatar key={w} name={w} size={who.length > 1 ? 28 : 40} />
          ))}
          <span className={clsx('note-kind', `is-${g.kind}`)}>
            {KIND_ICON[g.kind]}
          </span>
        </span>
        <span className="note-main" aria-hidden="true">
          <span className="note-line">
            <strong>{whoText(who)}</strong> {noteVerb(shown, isMine)}
            {namesTitle(shown) && (
              <>
                {' '}
                {title ? (
                  <strong className="note-title">{title}</strong>
                ) : grouped ? (
                  untitled(on)
                ) : (
                  <Skeleton w={120} h="0.9em" className="note-title-wait" />
                )}
              </>
            )}
            {g.kind === 'superlike' && n.qort != null && (
              <span className="note-qort tabular"> · {qortAmount(n.qort)}</span>
            )}
            {!on && g.kind !== 'comment' && !finding && !where && (
              <span className="note-gone"> · not found</span>
            )}
          </span>
          {n.text && <span className="note-text">“{n.text}”</span>}
          <span className="note-meta">
            {g.kind === 'superlike' && n.qort != null && (
              <span className="note-meta-qort">
                <span className="note-qort tabular">{qortAmount(n.qort)}</span>
                {' · '}
              </span>
            )}
            {timeAgo(n.at)}
            {manyNames && <> · for {n.to}</>}
            {torq && <span className="note-elsewhere"> · opens in Torq</span>}
          </span>
        </span>
        <span className="note-pic" aria-hidden="true">
          {video ? (
            <Thumb
              name={video.name}
              metadataId={video.identifier}
              durationSec={card.data?.duration}
              visible={visible}
              hoverable={false}
            />
          ) : on?.type === 'rev' ? (
            <RevTile on={on} visible={visible} />
          ) : on ? (
            <span className="note-tile">
              <ListVideo />
            </span>
          ) : finding ? (
            <span className="note-tile skeleton" />
          ) : torq ? (
            <span className="note-tile" data-tip="Opens in Torq">
              <ExternalLink />
            </span>
          ) : null}
        </span>
        {unread && <span className="note-dot" aria-hidden="true" />}
      </button>
    </li>
  );
}

/** Opening the page or the list under the bell checks again once the last check is this old. */
const OPEN_GAP = 15_000;

/** What the page and the list under the bell show: the notes, by day, and how the checking goes. */
export function useNotesView() {
  const session = useSession();
  const on = useSettings(anyKindOn);
  const notes = useNotes();
  // The first notes about videos are checked first (a moment at most), so a note about a video
  // deleted since does not show and then go.
  const firstVideos = useMemo(
    () =>
      notes
        ?.flatMap((n) => (n.on?.type === 'video' ? [{ name: n.on.name, metadataId: n.on.identifier }] : []))
        .slice(0, 12),
    [notes]
  );
  const checked = useChecked(firstVideos, 12);
  const state = useNotify((s) => s.state);
  const checking = useNotify((s) => s.checking);
  const now = useNow();
  const sections = useMemo(
    () =>
      notes && state
        ? groupNotes(notes, now, (n) => isUnread(state, n))
        : [],
    [notes, now, state]
  );
  // Opened from the bell or from a Qortal Hub alert: what the alert was about is looked for now,
  // unless a check has just run.
  useEffect(() => {
    void tick(OPEN_GAP, true);
  }, []);

  const names = useMemo(() => session?.names ?? [], [session?.names]);
  const isMine = useMemo(() => {
    const own = new Set(names.map((x) => x.toLowerCase()));
    return (name: string) => own.has(name.toLowerCase());
  }, [names]);
  const unread =
    (state && notes?.filter((n) => isUnread(state, n)).length) || 0;
  const first =
    !state || (state.lastCheck == null && (checking || !state.failed));
  // The last check failed while notes show (with none, the banner above them says so).
  const missed = Boolean(state?.failed && notes?.length);
  return { session, names, on, notes, checked, state, checking, sections, isMine, unread, first, missed };
}
type NotesView = ReturnType<typeof useNotesView>;

/** Signed out, no name, or every kind off: there are no notes to show. */
export const noNotes = (v: NotesView): boolean => !v.session || !v.names.length || !v.on;

/** Why there are no notes (see noNotes); null when there can be. */
export function NotesGate({ v }: { v: NotesView }) {
  if (!v.session)
    return (
      <EmptyState
        icon={<Bell />}
        title="Sign in to get notifications"
        action={
          <Button variant="primary" onClick={() => void signIn()}>
            Sign in
          </Button>
        }
      >
        See who likes, Super Likes and comments on what you publish.
      </EmptyState>
    );
  if (v.session.namesUnread)
    return (
      <EmptyState icon={<Bell />} title={noNameText('')}>
        Your notifications show once they are there.
      </EmptyState>
    );
  if (!v.names.length)
    return (
      <EmptyState icon={<Bell />} title="Notifications come with a name">
        Register a name to publish videos: likes, Super Likes, comments and
        replies for it show here.
      </EmptyState>
    );
  if (!v.on)
    return (
      <EmptyState
        icon={<Bell />}
        title="Notifications are off"
        action={
          <Button
            icon={<SettingsIcon />}
            onClick={() => navigate(NOTIFY_SETTINGS_PATH)}
          >
            Settings
          </Button>
        }
      >
        Turn on the kinds you want in Settings.
      </EmptyState>
    );
  return null;
}

/** The first `limit` rows of the sections (all of them without a limit). */
function firstRows(sections: NoteSection[], limit?: number): NoteSection[] {
  if (limit == null) return sections;
  const out: NoteSection[] = [];
  let left = limit;
  for (const s of sections) {
    if (left <= 0) break;
    const groups = s.groups.slice(0, left);
    left -= groups.length;
    out.push({ ...s, groups });
  }
  return out;
}

/**
 * The notes by day, or why there are none yet: a node that did not answer, the first check, or
 * nothing so far. `limit`: at most that many rows. `onOpen` runs just before a note opens.
 */
export function NoteSections({
  v,
  limit,
  onOpen,
}: {
  v: NotesView;
  limit?: number;
  onOpen?: () => void;
}) {
  const { notes, state, checking, checked, first, sections, names, isMine } = v;
  return (
    <>
      {!notes?.length && state?.failed && (
        <Banner
          tone="warning"
          action={
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void checkNow()}
              loading={checking}
            >
              Try again
            </Button>
          }
        >
          Your node did not answer. Trying again in a moment.
        </Banner>
      )}
      {!notes || (!notes.length && first) || !checked ? (
        <Waiting rows={limit == null ? undefined : 3} />
      ) : !notes.length ? (
        <EmptyState icon={<Bell />} title="Nothing yet">
          Likes, Super Likes, comments and replies for your videos, titles and
          Revs, and comments that mention you, show here.
        </EmptyState>
      ) : (
        firstRows(sections, limit).map((s) => (
          <section key={s.title} className="note-section">
            <h3 className="day-head">{s.title}</h3>
            <ul className="note-list">
              {s.groups.map((g) => (
                <NoteRow
                  key={g.key}
                  g={g}
                  isMine={isMine}
                  manyNames={names.length > 1}
                  unread={g.notes.some((n) => isUnread(state!, n))}
                  onOpen={onOpen}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}

/** How many rows the list under the bell shows at most; See all opens the rest. */
const PANEL_ROWS = 20;
/** How many downloads that ended it shows (with the running ones), so the notes still show. */
const PANEL_SAVES = 2;

/** The list under the bell: the downloads, then the newest notes (or why there are none). */
export function PanelNotes({ onOpen }: { onOpen: () => void }) {
  const v = useNotesView();
  return (
    <>
      <SaveList max={PANEL_SAVES} />
      {noNotes(v) ? (
        <NotesGate v={v} />
      ) : (
        <NoteSections v={v} limit={PANEL_ROWS} onOpen={onOpen} />
      )}
    </>
  );
}

/** The time Today, Yesterday and the rest are counted from: read again each minute. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}
