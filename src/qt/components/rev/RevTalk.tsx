// What a Rev's replies share wherever they show: in the sheet over it, in the list beside its button
// and in the rows of the overview. Replies, likes and reactions are public on QDN, in Torq's own
// formats, so they show in Torq too.
import clsx from 'clsx';
import { ArrowUp, Reply, Trash2, X } from 'lucide-react';
import {
  useId,
  useMemo,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { dateTime } from '../../lib/format';
import {
  useActiveName,
  useRecentNames,
  useSession,
  useSetActiveName,
} from '../../lib/queries';
import { revAgo, type Rev } from '../../lib/rev';
import { deleteRevReplyFlow, sendRevReplyFlow } from '../../lib/revQueries';
import {
  REV_REPLY_MAX,
  takeBackRevReactionTap,
  type RevReply,
} from '../../lib/revSocial';
import { threadRevReplies, type RevReplyLine } from '../../lib/revThreads.ts';
import { channelPath, Link } from '../../lib/router';
import { noNameText, signIn } from '../../lib/service';
import { errorText, toast } from '../../lib/store';
import { NameHints } from '../NameHints';
import { NameSwitch } from '../NameSwitch';
import { RichText } from '../RichText';
import { Avatar, Button, Skeleton } from '../ui';
import { useNameHints } from '../useNameHints';
import '../../styles/rev-talk.css';

/** Characters as Torq counts them (code points). */
const chars = (s: string) => Array.from(s);

// ---------------------------------------------------------------- what is being written

interface Draft {
  text: string;
  /** The reply it answers; null: the Rev. */
  to: RevReply | null;
  /** The Rev it is for: one box can serve several (a row of the overview). */
  rev: string | null;
}
const BLANK: Draft = { text: '', to: null, rev: null };

/**
 * What is being written, by the box's key: closing what shows it (Back, Escape, a tap beside it)
 * loses nothing, and the list beside a button and the sheet share one.
 */
const drafts = new Map<string, Draft>();
const watchers = new Set<() => void>();
const draftOf = (key: string) => drafts.get(key) ?? BLANK;
/** A reply's length as Torq counts it: an emoji is one sign. */
const signs = (text: string) => Array.from(text).length;

function put(key: string, change: Partial<Draft>): void {
  const next = { ...draftOf(key), ...change };
  if (next.text || next.to) drafts.set(key, next);
  else drafts.delete(key);
  for (const cb of watchers) cb();
}
const watch = (cb: () => void) => {
  watchers.add(cb);
  return () => void watchers.delete(cb);
};

/** A reply being written. */
export interface RevTalk {
  text: string;
  /** The reply it answers; null: the Rev. */
  to: RevReply | null;
  type: (text: string) => void;
  /** Answers this reply (null: the Rev again), of another of the box's Revs with `rev`. */
  aim: (to: RevReply | null, rev?: string) => void;
  send: () => void;
}

/** The Rev a box that serves several is being written for; null: nothing is written in it. */
export const useAimedRev = (key: string): string | null =>
  useSyncExternalStore(watch, () => draftOf(key).rev);

/** The reply being written to a Rev, or to one of its `replies` (`key`: the box's, the Rev's own). */
export function useRevTalk(
  rev: Rev,
  replies: readonly RevReply[] | undefined,
  key = rev.identifier
): RevTalk {
  const kept = useSyncExternalStore(watch, () => draftOf(key));
  const id = rev.identifier;
  // Words for a Rev that is gone from the box never go to another one.
  const draft = kept.rev === id ? kept : BLANK;
  // The reply it answered went away (deleted): it answers the Rev instead.
  const to =
    draft.to && replies?.some((r) => r.identifier === draft.to?.identifier)
      ? draft.to
      : null;
  return {
    text: draft.text,
    to,
    type: (text) =>
      put(key, {
        text: chars(text).slice(0, REV_REPLY_MAX).join(''),
        to: draft.to,
        rev: id,
      }),
    aim: (next, of = id) =>
      put(key, { text: draft.text, to: next, rev: of }),
    send: () => {
      const { text } = draft;
      if (!text.trim()) return;
      put(key, BLANK);
      sendRevReplyFlow(
        rev,
        text,
        to ? { name: to.name, identifier: to.identifier } : undefined
      ).catch(() => {
        // It did not go out: the words are back, unless others were written since.
        if (!draftOf(key).text) put(key, { text, to, rev: id });
      });
    },
  };
}

/** A Rev's replies as conversations. */
export function useRevLines(
  replies: RevReply[] | undefined
): RevReplyLine<RevReply>[] | undefined {
  return useMemo(() => replies && threadRevReplies(replies), [replies]);
}

/** The newest of your own that is on its way: it is brought into view where it lands. */
export const newestSent = (
  replies: readonly RevReply[] | undefined
): string | null =>
  (replies ?? []).reduce<RevReply | null>(
    (newest, r) =>
      r.state && (!newest || r.createdAt >= newest.createdAt) ? r : newest,
    null
  )?.identifier ?? null;

/**
 * Scrolls a list to one of its replies: just into view, or to its middle. Only the list moves
 * (scrollIntoView would move the Rev under it too).
 */
export function scrollToReply(
  list: HTMLElement | null,
  identifier: string,
  middle = false
): void {
  const row = Array.from(
    list?.querySelectorAll<HTMLElement>('[data-reply]') ?? []
  ).find((el) => el.dataset.reply === identifier);
  if (!list || !row) return;
  const box = list.getBoundingClientRect();
  const at = row.getBoundingClientRect();
  if (middle)
    list.scrollTop +=
      at.top - box.top - Math.max(0, (box.height - at.height) / 2);
  else if (at.top < box.top) list.scrollTop += at.top - box.top;
  else if (at.bottom > box.bottom)
    list.scrollTop += Math.min(at.bottom - box.bottom, at.top - box.top);
}

// ---------------------------------------------------------------- one reply

/** When a reply came, or that it is still on its way. */
const whenOf = (r: RevReply) =>
  r.state === 'sending'
    ? 'Sending…'
    : r.state === 'waiting'
      ? 'Waiting for approval'
      : r.createdAt
        ? revAgo(r.createdAt)
        : '';

export function RevReplyRow({
  rev,
  line: { reply: r, depth, to },
  faces,
  order,
  answered,
  lit,
  onAnswer,
  onOpen,
}: {
  rev: Rev;
  line: RevReplyLine<RevReply>;
  /** How big the avatars are: of a reply to the Rev, and of an answer under one. */
  faces: readonly [number, number];
  /** Its place among the rows that come in one after another. */
  order?: number;
  /** The reply being answered: marked while you write. */
  answered?: boolean;
  /** The one a notification was about: it glows for a moment. */
  lit?: boolean;
  onAnswer?: (r: RevReply) => void;
  /** A press on it, not on a name, a link or a button in it. */
  onOpen?: () => void;
}) {
  const channel = channelPath(r.name);
  const takeBack = () => {
    try {
      takeBackRevReactionTap(r.waitingId!);
    } catch (e) {
      toast.error('Could not take it back', errorText(e));
    }
  };
  return (
    <div
      className={clsx('rt-reply', order !== undefined && 'rt-rise')}
      data-reply={r.identifier}
      data-depth={depth}
      data-pending={Boolean(r.state) || undefined}
      data-answered={answered || undefined}
      data-lit={lit || undefined}
      data-open={Boolean(onOpen) || undefined}
      style={
        order ? { animationDelay: `${Math.min(order, 8) * 25}ms` } : undefined
      }
      onClick={
        onOpen &&
        ((e) => {
          if (!(e.target as Element).closest('a, button')) onOpen();
        })
      }
    >
      <Link to={channel} className="rt-face" tabIndex={-1} aria-hidden>
        <Avatar name={r.name} size={faces[depth]} />
      </Link>
      <div className="rt-body">
        <div className="rt-meta">
          <Link to={channel} className="rt-name">
            {r.name}
          </Link>
          {r.author && <span className="rt-author">Author</span>}
          <span
            className="rt-when"
            title={r.createdAt ? dateTime(r.createdAt) : undefined}
          >
            {whenOf(r)}
          </span>
          {r.app && (
            <span className="rt-app" data-tip={`Written in ${r.app}`}>
              {r.app}
            </span>
          )}
          {onAnswer && !r.state && (
            <button
              type="button"
              className="rt-answer"
              aria-label={`Reply to ${r.name}`}
              onClick={() => onAnswer(r)}
            >
              Reply
            </button>
          )}
        </div>
        {to && (
          <div className="rt-to">
            <Reply aria-hidden /> Replying to{' '}
            <Link to={channelPath(to)}>@{to}</Link>
          </div>
        )}
        <p className="rt-text">
          <RichText text={r.text} mentions elsewhere />
        </p>
      </div>
      {r.state === 'waiting' && r.waitingId ? (
        <button
          type="button"
          className="rt-tool"
          aria-label="Take back reaction"
          data-tip="Take back"
          onClick={takeBack}
        >
          <X />
        </button>
      ) : (
        r.own &&
        r.source === 'torq' &&
        !r.state && (
          <button
            type="button"
            className="rt-tool rt-delete"
            aria-label="Delete reply"
            data-tip="Delete"
            onClick={() => void deleteRevReplyFlow(rev, r)}
          >
            <Trash2 />
          </button>
        )
      )}
    </div>
  );
}

/** Still rows while the replies or likes are read. */
export function RevTalkWait({ what }: { what: string }) {
  return (
    <div className="rt-wait" role="status" aria-label={`Loading ${what}`}>
      {['80%', '55%', '70%'].map((w) => (
        <div key={w} className="rt-reply">
          <Skeleton w={32} h={32} r={16} style={{ flex: 'none' }} />
          <div className="rt-body">
            <Skeleton w="36%" h={11} />
            <Skeleton w={w} h={11} style={{ marginTop: 8 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- the box

/**
 * The box a reply is written in, with whom it answers above it. Enter sends, Shift and Enter start
 * a new line, Escape while answering a reply goes back to answering the Rev. After an "@" it lists
 * names to pick from.
 */
export function RevReplyBox({
  talk,
  field,
  placeholder,
  face,
  note,
  onFocus,
  onBlur,
}: {
  talk: RevTalk;
  field: RefObject<HTMLTextAreaElement | null>;
  /** What an empty box says, when it answers the Rev. */
  placeholder: string;
  /** With your avatar beside it. */
  face?: boolean;
  /** With a line under it that says where the reply goes, and as whom. */
  note?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const session = useSession();
  const me = useActiveName();
  const recent = useRecentNames();
  const setActive = useSetActiveName();
  const hints = useNameHints(field, talk.type, REV_REPLY_MAX, true, signs);
  const listId = useId();
  if (!session)
    return (
      <div className="rt-signin">
        <span>Sign in with a Qortal name to reply.</span>
        <Button size="sm" onClick={() => void signIn()}>
          Sign in
        </Button>
      </div>
    );
  if (!me)
    return <div className="rt-signin">{noNameText('Register a Qortal name to reply.')}</div>;
  const { text, to } = talk;
  const says = to ? `Reply to ${to.name}…` : placeholder;
  const left = REV_REPLY_MAX - chars(text).length;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    talk.send();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (hints.onKey(e)) return;
    if (e.key === 'Escape' && to) {
      e.preventDefault();
      talk.aim(null);
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      talk.send();
    }
  };
  return (
    <form className="rt-form" onSubmit={submit}>
      {to && (
        <div className="rt-aim">
          <Reply aria-hidden />
          <span className="truncate">
            Replying to <b>{to.name}</b>
          </span>
          <button
            type="button"
            className="rt-tool"
            aria-label="Reply to the Rev instead"
            onClick={() => {
              talk.aim(null);
              field.current?.focus({ preventScroll: true });
            }}
          >
            <X />
          </button>
        </div>
      )}
      <div className="rt-write">
        {face && <Avatar name={me} size={32} />}
        <div className="rt-field" data-hints>
          <textarea
            ref={field}
            rows={1}
            value={text}
            aria-label={says.replace('…', '')}
            placeholder={says}
            enterKeyHint="send"
            aria-autocomplete="list"
            aria-controls={hints.open ? listId : undefined}
            aria-activedescendant={
              hints.open && hints.rows.length
                ? `${listId}-${hints.index}`
                : undefined
            }
            onChange={(e) => {
              talk.type(e.target.value);
              hints.follow();
            }}
            onSelect={hints.follow}
            onKeyDown={onKeyDown}
            onFocus={onFocus}
            onBlur={() => {
              hints.close();
              onBlur?.();
            }}
          />
          {left <= 40 && (
            <span className="rt-left" data-low={left <= 10 || undefined}>
              {left}
            </span>
          )}
          <button
            type="submit"
            className="rt-send"
            aria-label="Send reply"
            disabled={!text.trim()}
          >
            <ArrowUp />
          </button>
        </div>
        {hints.open && <NameHints hints={hints} field={field} id={listId} />}
      </div>
      {note && (
        <p className="rt-note">
          {session.names.length > 1 ? (
            <>
              Replies are public on QDN, as{' '}
              <NameSwitch
                variant="compact"
                prefix=""
                heading="Reply as"
                value={me}
                names={session.names}
                primary={session.primaryName}
                recent={recent}
                onChange={setActive}
              />
            </>
          ) : (
            'Replies are public on QDN.'
          )}
        </p>
      )}
    </form>
  );
}

/** Nothing there (yet), and what to do about it. */
export function RevTalkEmpty({
  icon,
  title,
  children,
  onRetry,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="rt-empty">
      {icon}
      <strong>{title}</strong>
      {children && <span>{children}</span>}
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
