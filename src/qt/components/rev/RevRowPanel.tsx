// A row's likes and replies in the grid of all Revs, as in Torq: beside its last Rev how many there
// are, with who reacted in a card, and the replies, which unfold under the row. Each Rev's are beside
// a picture of it, and the box under them replies to the one it is aimed at.
import { ChevronDown, Heart } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { compact } from '../../lib/format';
import { useLikersCard } from '../../lib/likers';
import { scrollMotion } from '../../lib/motion';
import { useActiveName, useSession } from '../../lib/queries';
import type { Rev } from '../../lib/rev';
import { reactionsOf } from '../../lib/revGrid.ts';
import { useRevRow } from '../../lib/revQueries';
import type { RevReply } from '../../lib/revSocial';
import { threadRevReplies } from '../../lib/revThreads.ts';
import { RevReactionsCard } from './RevCountCards';
import { RevFace } from './RevFace';
import { RepliesIcon } from './RevRail';
import {
  RevReplyBox,
  RevReplyRow,
  RevTalkEmpty,
  RevTalkWait,
  useAimedRev,
  useRevTalk,
} from './RevTalk';

const FACES = [26, 22] as const;
/** Who reacted opens after the mouse rests this long on the likes; its code is here already. */
const CARD = { wait: 140, load: () => undefined };

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * Scrolls the grid until this is in view. Now and then a browser drops a smooth scroll asked for
 * twice while the list changes: the grid that has not moved by then goes there at once.
 */
function bringIntoView(el: HTMLElement | null): () => void {
  if (!el) return () => undefined;
  const list = el.closest('.rg-scroll, .page-scroll');
  const from = list?.scrollTop;
  el.scrollIntoView({ block: 'nearest', behavior: scrollMotion() });
  const timer = window.setTimeout(() => {
    if (list?.scrollTop === from)
      el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, 300);
  return () => window.clearTimeout(timer);
}

export function RevRowPanel({
  rowKey,
  revs,
  labelOf,
  ask,
  onPick,
  onLink,
}: {
  /** The row's own name, whichever Revs it has: what is being written is kept under it. */
  rowKey: string;
  /** The row's Revs, as it shows them. */
  revs: readonly Rev[];
  /** What a Rev is called here: its age, or the time of its day. */
  labelOf: (r: Rev) => string;
  /** Reply to this one of them (its menu asked): unfolds, with the cursor in the box. */
  ask: { id: string } | null;
  onPick: (id: string) => void;
  /** Marks the Rev whose replies the mouse is on, or that is written to. */
  onLink: (id: string | null) => void;
}) {
  const threadId = useId();
  const me = useActiveName();
  const session = useSession();
  const owner = revs[0].name;
  const own = Boolean(
    session?.names.some((n) => n.toLowerCase() === owner.toLowerCase())
  );
  const several = revs.length > 1;
  const [open, setOpen] = useState(false);
  // The replies are read once wanted: unfolded, or for who reacted.
  const [wanted, setWanted] = useState(false);
  const row = useRevRow(revs, wanted);
  const [target, setTarget] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const foot = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const read = row.each.some((one) => one.replies);
  const all = row.each.flatMap((one) => one.replies ?? []);
  const newest = revs.reduce((a, b) => (b.created >= a.created ? b : a));
  const draftKey = `row:${rowKey}`;
  const written = useAimedRev(draftKey);
  const one = (id: string | null) => revs.find((r) => r.identifier === id);
  const aimed = one(written) ?? one(target) ?? newest;
  const talk = useRevTalk(
    aimed,
    row.each.find((x) => x.rev.identifier === aimed.identifier)?.replies,
    draftKey
  );

  // ------------------------------------------------ the counts, and who reacted

  const likesKnown = row.each.some((one) => one.likes.known);
  const likers = row.each.flatMap((one) => one.likes.likers);
  const likeCount = likers.length;
  const replyCount = row.each.reduce<number | null>((sum, one) => {
    const n = one.replies?.length ?? one.count;
    return n === null ? sum : (sum ?? 0) + n;
  }, null);
  const card = useLikersCard(likesKnown, CARD);
  const byMouse = (e: PointerEvent) => e.pointerType === 'mouse';

  // ------------------------------------------------ the Rev that is meant

  const linked = open
    ? (pointed ?? (focused || talk.to ? aimed.identifier : null))
    : null;
  const link = useRef(onLink);
  useEffect(() => {
    link.current = onLink;
  });
  useEffect(() => link.current(linked), [linked]);
  useEffect(() => () => link.current(null), []);

  // Unfolded at the foot of the grid it comes into view, down to its box: as it unfolds, and again
  // once the replies of all of them are there and made it taller.
  useEffect(() => {
    if (!open) return;
    return bringIntoView(foot.current);
  }, [open, row.loading]);
  const write = () =>
    requestAnimationFrame(() => {
      field.current?.focus({ preventScroll: true });
      bringIntoView(foot.current);
    });
  const [asked, setAsked] = useState(ask);
  if (ask !== asked) {
    setAsked(ask);
    if (ask) {
      setWanted(true);
      setOpen(true);
      setTarget(ask.id);
    }
  }
  const aim = useRef(talk.aim);
  useEffect(() => {
    aim.current = talk.aim;
  });
  useEffect(() => {
    if (!ask) return;
    aim.current(null, ask.id);
    const raf = write();
    return () => cancelAnimationFrame(raf);
  }, [ask]);

  const answer = (rev: Rev, to: RevReply | null) => {
    setTarget(rev.identifier);
    talk.aim(to, rev.identifier);
    write();
  };
  /** Escape with words in the box only leaves the box. */
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !talk.text) return;
    if (e.target !== field.current) return;
    e.preventDefault();
    field.current?.blur();
  };

  const placeholder = !several
    ? own
      ? 'Reply…'
      : `Reply to ${owner}…`
    : own
      ? `Reply on your ${labelOf(aimed)} Rev…`
      : `Reply to ${owner}’s ${labelOf(aimed)} Rev…`;
  const lines = (rev: Rev, replies: RevReply[]) =>
    threadRevReplies(replies).map((line) => (
      <RevReplyRow
        key={line.reply.identifier}
        rev={rev}
        line={line}
        faces={FACES}
        answered={talk.to?.identifier === line.reply.identifier}
        onAnswer={me ? (r) => answer(rev, r) : undefined}
      />
    ));
  const talked = row.each.flatMap(({ rev, replies }) =>
    replies?.length ? [{ rev: rev as Rev, replies }] : []
  );

  return (
    <>
      <div
        className="rg-sum"
        role="group"
        aria-label={`Likes and replies on ${owner}’s Revs`}
        data-open={open || undefined}
      >
        <button
          type="button"
          className="rg-count"
          aria-label={
            likesKnown
              ? `${plural(likeCount, 'like', 'likes')}. Who reacted`
              : 'Counting likes'
          }
          aria-expanded={card.open}
          aria-haspopup="dialog"
          disabled={!likesKnown}
          {...card.anchorProps}
          onPointerEnter={(e) => {
            card.anchorProps.onPointerEnter(e);
            if (byMouse(e)) setWanted(true);
          }}
          onClick={() => {
            setWanted(true);
            if (card.open) card.close();
            else card.show();
          }}
        >
          <Heart className="rg-heart" aria-hidden />
          <b>{likesKnown ? compact(likeCount) : '–'}</b>
          <span>{likeCount === 1 ? 'like' : 'likes'}</span>
        </button>
        <button
          type="button"
          className="rg-count"
          aria-label={
            replyCount === null
              ? 'Replies'
              : plural(replyCount, 'reply', 'replies')
          }
          aria-expanded={open}
          aria-controls={open ? threadId : undefined}
          data-tip={open ? 'Hide the replies' : 'Show the replies'}
          onPointerEnter={(e) => {
            // The mouse on its way to a press: they are read already.
            if (byMouse(e)) setWanted(true);
          }}
          onClick={() => {
            setWanted(true);
            setOpen((was) => !was);
          }}
        >
          <RepliesIcon />
          <b>{replyCount === null ? '–' : compact(replyCount)}</b>
          <span>{replyCount === 1 ? 'reply' : 'replies'}</span>
          <ChevronDown className="rg-chev" aria-hidden />
        </button>
        {card.open && (
          <RevReactionsCard
            card={card}
            people={reactionsOf(likers, all)}
            loading={row.loading && !read}
          />
        )}
      </div>
      {open && (
        <div
          id={threadId}
          className="rg-thread"
          data-talk="row"
          role="region"
          aria-label={`Replies on ${owner}’s Revs`}
          onKeyDown={onKeyDown}
        >
          <div className="rg-thread-list">
            {row.failed ? (
              <RevTalkEmpty
                title="The replies did not load"
                onRetry={row.reload}
              />
            ) : !read || (row.loading && !talked.length) ? (
              <RevTalkWait what="replies" />
            ) : !talked.length ? (
              <RevTalkEmpty title="No replies yet">
                {own ? undefined : `Be the first to reply to ${owner}.`}
              </RevTalkEmpty>
            ) : several ? (
              talked.map(({ rev, replies }) => (
                <div
                  key={rev.identifier}
                  className="rg-group"
                  onPointerEnter={() => setPointed(rev.identifier)}
                  onPointerLeave={() => setPointed(null)}
                >
                  <button
                    type="button"
                    className="rg-thumb"
                    aria-label={`Play the ${labelOf(rev)} Rev`}
                    data-tip="Play this Rev"
                    onClick={() => onPick(rev.identifier)}
                  >
                    <RevFace rev={rev} near />
                  </button>
                  <div className="rg-group-talk">
                    <div className="rg-group-head">
                      <span>
                        On the <b>{labelOf(rev)}</b> Rev ·{' '}
                        {plural(replies.length, 'reply', 'replies')}
                      </span>
                      {me && (
                        <button
                          type="button"
                          className="rt-answer"
                          aria-label={`Reply on the ${labelOf(rev)} Rev`}
                          onClick={() => answer(rev, null)}
                        >
                          Reply
                        </button>
                      )}
                    </div>
                    {lines(rev, replies)}
                  </div>
                </div>
              ))
            ) : (
              lines(talked[0].rev, talked[0].replies)
            )}
            {read && row.partial && (
              <div className="rt-partial">
                Other replies did not load
                <button type="button" onClick={row.reload}>
                  Try again
                </button>
              </div>
            )}
          </div>
          <div ref={foot} className="rg-thread-foot">
            <RevReplyBox
              talk={talk}
              field={field}
              placeholder={placeholder}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
            />
          </div>
        </div>
      )}
    </>
  );
}
