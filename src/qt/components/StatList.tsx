// The list behind one of the numbers on a channel's page: who liked, Super Liked or commented, or
// which videos the channel liked, paid or wrote about. A dialog; a sheet from the bottom on phones.
import clsx from 'clsx';
import { ListVideo, MessageCircle, ThumbsUp, Zap } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Count } from '../lib/channelStats';
import { num, qortShort, qortText, timeAgo } from '../lib/format';
import { useIsGone } from '../lib/gone';
import { useCard } from '../lib/queries';
import { channelPath, Link, playlistPath, setQuery, watchPath } from '../lib/router';
import { prettyTitle, titleHint } from '../lib/service';
import { usePlaylistTitle, useSaid, useStatList, type About, type ListKind, type StatItem } from '../lib/statLists';
import { LEGACY_COMMENT_BASE } from '../lib/threads';
import { RichText } from './RichText';
import { Avatar, EmptyState, Modal, Segmented, Skeleton, Spinner } from './ui';
import { Thumb, useVisible } from './VideoCard';
import '../styles/stat-list.css';

const HEAD: Record<ListKind, { title: string; icon: ReactNode }> = {
  likes: { title: 'Likes received', icon: <ThumbsUp /> },
  superlikes: { title: 'Super Likes received', icon: <Zap /> },
  given: { title: 'Super Likes given', icon: <Zap /> },
  comments: { title: 'Comments received', icon: <MessageCircle /> },
  liked: { title: 'Videos liked', icon: <ThumbsUp /> },
  wrote: { title: 'Comments written', icon: <MessageCircle /> },
};
/** Lists of what others sent to this channel start with the person; the others with the video. */
const PEOPLE: ListKind[] = ['likes', 'superlikes', 'comments'];
/** Rows drawn at first, and added each time the end comes near. */
const STEP = 40;

type Order = 'new' | 'qort';
/** Where the list opened last was left: Back from one of its videos comes back there. */
let spot: { of: string; top: number; max: number; order: Order } | null = null;

export function openStatList(kind: ListKind): void {
  spot = null;
  setQuery({ list: kind });
}

const aboutPath = (a: About) => (a.service === 'PLAYLIST' ? playlistPath(a.name, a.identifier) : watchPath(a.name, a.identifier));

function Row({ item, kind }: { item: StatItem; kind: ListKind }) {
  const [ref, visible] = useVisible<HTMLLIElement>('600px');
  const said = useSaid(item.row, visible);
  const about = item.about === undefined && item.row ? (said.isPending ? undefined : (said.data?.about ?? null)) : item.about;
  // A video its publisher deleted: said so, with no link, picture or old title.
  const deleted = useIsGone(about?.service === 'DOCUMENT' ? about.name : null, about?.service === 'DOCUMENT' ? about.identifier : null);
  const video = about?.service === 'DOCUMENT' && !deleted ? about : null;
  const card = useCard(video?.name ?? '', video?.identifier ?? '', visible && Boolean(video));
  const playlist = usePlaylistTitle(about, visible);
  const title = video ? (card.data?.title ?? titleHint(video.name, video.identifier) ?? prettyTitle(video.identifier)) : playlist;
  const people = PEOPLE.includes(kind);

  const when = <span className="stat-row-when">{timeAgo(item.at)}</span>;
  const amount = item.qort != null && (
    <span className="stat-row-qort tabular">
      <Zap aria-hidden />
      {qortShort(item.qort)}
    </span>
  );
  const link = deleted ? (
    <span className="stat-row-gone">A video its publisher deleted</span>
  ) : about ? (
    <Link to={aboutPath(about)} className="stat-row-go">
      {title ?? <Skeleton w="60%" h="0.9em" />}
    </Link>
  ) : about === undefined ? (
    <Skeleton w="70%" h="0.9em" />
  ) : (
    <span className="stat-row-gone">{item.row?.about?.startsWith('app:') ? 'A series' : item.row?.identifier.startsWith(LEGACY_COMMENT_BASE) ? 'An older video' : 'A video that was not found'}</span>
  );
  const text = item.row && (said.isPending ? <Skeleton w="85%" h="0.9em" /> : said.isError ? <span className="stat-row-gone">This has not reached your node yet.</span> : said.data.text ? <RichText text={said.data.text} mentions elsewhere /> : said.data.media ? <span className="stat-row-gone">A picture</span> : null);
  const picture = (
    <div className="stat-row-pic">
      {video ? <Thumb name={video.name} metadataId={video.identifier} durationSec={card.data?.duration} visible={visible} hoverable={false} /> : <div className={clsx('stat-row-none', about === undefined && 'skeleton')}>{about === undefined ? null : <ListVideo aria-hidden />}</div>}
    </div>
  );
  return (
    <li ref={ref} className={clsx('stat-row', people ? 'of-people' : 'of-videos')}>
      {people ? (
        <>
          <Link to={channelPath(item.who)} className="stat-row-face" tabIndex={-1} aria-hidden="true">
            <Avatar name={item.who} size={40} ring="tap" onPlay={() => setQuery({ list: null })} />
          </Link>
          <div className="stat-row-main">
            <div className="stat-row-top">
              <Link to={channelPath(item.who)} className="stat-row-name">
                {item.who}
              </Link>
              {amount}
              {when}
            </div>
            {text && <div className="stat-row-text">{text}</div>}
            <div className="stat-row-video">{link}</div>
          </div>
          {picture}
        </>
      ) : (
        <>
          {picture}
          <div className="stat-row-main">
            <div className="stat-row-title">{link}</div>
            <div className="stat-row-top">
              {about && (
                <Link to={channelPath(about.name)} className="stat-row-name">
                  {about.name}
                </Link>
              )}
              {amount}
              {when}
            </div>
            {text && <div className="stat-row-text">{text}</div>}
          </div>
        </>
      )}
    </li>
  );
}

function Waiting({ people }: { people: boolean }) {
  return (
    <ul className="stat-rows" role="status" aria-label="Loading">
      {['58%', '74%', '46%', '66%', '52%'].map((w) => (
        <li key={w} className={clsx('stat-row', people ? 'of-people' : 'of-videos')}>
          {people ? <Skeleton w={40} h={40} r={20} /> : <div className="stat-row-pic"><div className="stat-row-none skeleton" /></div>}
          <div className="stat-row-main">
            <Skeleton w={w} h={13} />
            <Skeleton w="34%" h={11} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function StatListDialog({ name, kind, count }: { name: string; kind: ListKind; count: Count | null | undefined }) {
  const { items, reading, removed, hidden } = useStatList(name, kind);
  const of = `${kind}/${name}`;
  const [back] = useState(() => (spot?.of === of ? spot : null));
  const [max, setMax] = useState(back?.max ?? STEP);
  const [order, setOrder] = useState<Order>(back?.order ?? 'new');
  const box = useRef<HTMLDivElement>(null);
  const people = PEOPLE.includes(kind);
  const money = kind === 'superlikes' || kind === 'given';
  const rows = items && order === 'qort' ? [...items].sort((a, b) => (b.qort ?? 0) - (a.qort ?? 0)) : items;

  // Back at the same row after a video, once the rows are there.
  const some = Boolean(rows?.length);
  useLayoutEffect(() => {
    if (some && back && box.current) box.current.scrollTop = back.top;
  }, [some, back]);
  const left = useRef({ top: back?.top ?? 0, max, order });
  useEffect(() => {
    left.current = { ...left.current, max, order };
  });
  useEffect(() => {
    const at = left;
    return () => {
      spot = { of, ...at.current };
    };
  }, [of]);

  const { title, icon } = HEAD[kind];
  const n = count?.n ?? items?.length;
  return (
    <Modal
      open
      wide
      onClose={() => setQuery({ list: null })}
      icon={icon}
      title={
        <>
          {title}
          <span className="stat-list-sub tabular">
            {name}
            {n !== undefined && ` · ${num(n)}${count?.more === 'least' ? '+' : ''}`}
            {money && count?.qort != null && ` · ${qortText(count.qort)}`}
          </span>
        </>
      }
    >
      {money && (items?.length ?? 0) > 1 && (
        <Segmented
          value={order}
          onChange={(o) => {
            setOrder(o);
            box.current?.scrollTo({ top: 0 });
          }}
          options={[
            { value: 'new', label: 'Newest' },
            { value: 'qort', label: 'Most QORT' },
          ]}
        />
      )}
      <div
        ref={box}
        className="stat-list"
        onScroll={(e) => {
          const el = e.currentTarget;
          left.current.top = el.scrollTop;
          if (rows && max < rows.length && el.scrollHeight - el.scrollTop - el.clientHeight < 800) setMax(max + STEP);
        }}
      >
        {rows === null ? (
          <EmptyState icon={icon} title="The list did not load">
            Your node did not answer. Try again in a moment.
          </EmptyState>
        ) : !rows?.length && reading ? (
          <Waiting people={people} />
        ) : (
          <>
            {rows!.length > 0 && (
              <ul className="stat-rows">
                {rows!.slice(0, max).map((item) => (
                  <Row key={item.key} item={item} kind={kind} />
                ))}
              </ul>
            )}
            {reading ? (
              <p className="stat-list-note" role="status">
                <Spinner /> Still looking through the network…
              </p>
            ) : (
              <>
                {removed > 0 && <p className="stat-list-note">{removed === 1 ? '1 more was for a video that is no longer there.' : `${num(removed)} more were for videos that are no longer there.`}</p>}
                {hidden > 0 && <p className="stat-list-note">{hidden === 1 ? '1 more was for a video of a channel you hid.' : `${num(hidden)} more were for videos of channels you hid.`}</p>}
                {count?.more === 'least' && <p className="stat-list-note">Not all of them could be read from your node.</p>}
                {!rows!.length && !removed && !hidden && <p className="stat-list-note">Nothing here yet.</p>}
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
