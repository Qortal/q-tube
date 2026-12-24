// "Add videos" in the playlist editor: the owner's channel, all your channels, a Q-Tube search, or a
// pasted link. Videos already in the list are marked and cannot be added twice.
import { Check, Link2, ListVideo, Plus, Search, Tv, Users } from 'lucide-react';
import { useState } from 'react';
import { timeAgo } from '../../lib/format';
import { useCard, useFeed, useSession } from '../../lib/queries';
import { prettyTitle } from '../../lib/service';
import { LikeCount } from '../LikeCount';
import { Button, EmptyState, Segmented, Skeleton, useDebounced } from '../ui';
import { Thumb, useVisible } from '../VideoCard';
import { LoadError } from './LoadError';

export interface PickedVideo {
  name: string;
  metadataId: string;
  title: string;
}

type Tab = 'channel' | 'mine' | 'search' | 'link';

/** A Q-Tube video link (`qortal://APP/Q-Tube/video/<name>/<id>`, a Hub address or a path) as name and listing id. */
function parseVideoLink(raw: string): { name: string; metadataId: string } | null {
  const m = /(?:^|\/)video\/([^/?#\s]+)\/([^/?#\s]+)/i.exec(raw.trim());
  if (!m) return null;
  let name: string;
  let id: string;
  try {
    name = decodeURIComponent(m[1]).trim();
    id = decodeURIComponent(m[2]).trim();
  } catch {
    return null;
  }
  if (!name || !id.startsWith('qtube_vid_')) return null;
  return { name, metadataId: id.endsWith('_metadata') ? id : `${id}_metadata` };
}

function PickRow({ v, has, onAdd }: { v: { name: string; metadataId: string; title: string; created?: number | null }; has: boolean; onAdd: (v: PickedVideo) => void }) {
  const [ref, visible] = useVisible<HTMLLIElement>('200px');
  const card = useCard(v.name, v.metadataId, visible);
  const title = card.data?.title || v.title || prettyTitle(v.metadataId);
  return (
    <li ref={ref} className="ple-pick">
      <div className="ple-thumb">
        <Thumb name={v.name} metadataId={v.metadataId} durationSec={card.data?.duration} visible={visible} hoverable={false} />
      </div>
      <div className="grow ple-pick-text">
        <div className="clamp-2 ple-pick-title" title={title}>
          {title}
        </div>
        <div className="faint truncate">
          {v.name}
          {v.created ? ` · ${timeAgo(v.created)}` : ''}
          <LikeCount v={v} sep />
        </div>
      </div>
      {has ? (
        <span className="ple-in" aria-label="Already in the list">
          <Check /> In the list
        </span>
      ) : (
        <Button size="sm" icon={<Plus />} onClick={() => onAdd({ name: v.name, metadataId: v.metadataId, title })} aria-label={`Add “${title}”`}>
          Add
        </Button>
      )}
    </li>
  );
}

function FeedPicks({ q, enabled, has, onAdd, empty }: { q: { names?: string[]; query?: string }; enabled: boolean; has: (v: { name: string; metadataId: string }) => boolean; onAdd: (v: PickedVideo) => void; empty: string }) {
  const feed = useFeed({ ...q, limit: 24 }, enabled);
  if (!enabled) return null;
  if (feed.isLoading) return <Skeleton h={160} r={12} />;
  if (feed.isError && !feed.items.length) return <LoadError what="The videos could not be loaded." error={feed.error} retry={() => void feed.refetch()} />;
  if (!feed.items.length) return <EmptyState icon={<ListVideo />} title={empty} />;
  return (
    <>
      <ul className="ple-picks">
        {feed.items.map((v) => (
          <PickRow key={`${v.name}/${v.metadataId}`} v={v} has={has(v)} onAdd={onAdd} />
        ))}
      </ul>
      {feed.isFetchNextPageError && <LoadError what="More videos could not be loaded." error={feed.error} busy={feed.isFetching} retry={() => void feed.fetchNextPage()} />}
      {feed.hasNextPage && !feed.isFetchNextPageError && (
        <div className="row mt-8" style={{ justifyContent: 'center' }}>
          <Button variant="ghost" size="sm" loading={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
            Load more
          </Button>
        </div>
      )}
    </>
  );
}

function LinkPick({ has, onAdd }: { has: (v: { name: string; metadataId: string }) => boolean; onAdd: (v: PickedVideo) => void }) {
  const [text, setText] = useState('');
  const parsed = parseVideoLink(text);
  const card = useCard(parsed?.name ?? '', parsed?.metadataId ?? '', Boolean(parsed));
  return (
    <div className="col gap-8">
      <div className="input-wrap">
        <Link2 />
        <input className="input" placeholder="qortal://APP/Q-Tube/video/…" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} aria-label="Link to a Q-Tube video" />
      </div>
      {text.trim() && !parsed && <p className="faint">That is not a link to a Q-Tube video. Copy it with Share on the video’s page.</p>}
      {parsed && card.isLoading && <Skeleton h={64} r={12} />}
      {parsed && card.isError && <LoadError what="The video could not be loaded." error={card.error} retry={() => void card.refetch()} />}
      {parsed && card.isSuccess && !card.data && <p className="faint">No video was found at that link.</p>}
      {parsed && card.data && (
        <ul className="ple-picks">
          <PickRow v={{ ...parsed, title: card.data.title }} has={has(parsed)} onAdd={onAdd} />
        </ul>
      )}
    </div>
  );
}

export function AddVideos({ owner, has, onAdd }: { owner: string; has: (v: { name: string; metadataId: string }) => boolean; onAdd: (v: PickedVideo) => void }) {
  const session = useSession();
  const names = session?.names ?? [];
  const [tab, setTab] = useState<Tab>('channel');
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim(), 300);
  return (
    <div className="ple-add">
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'channel', label: 'This channel', icon: <Tv /> },
          ...(names.length > 1 ? [{ value: 'mine' as const, label: 'Your channels', icon: <Users /> }] : []),
          { value: 'search', label: 'Search Q-Tube', icon: <Search /> },
          { value: 'link', label: 'Paste a link', icon: <Link2 /> },
        ]}
      />
      <div className="ple-add-body">
        {tab === 'channel' && <FeedPicks key={owner} q={{ names: [owner] }} enabled={Boolean(owner)} has={has} onAdd={onAdd} empty={`${owner} has no videos yet`} />}
        {tab === 'mine' && <FeedPicks q={{ names }} enabled={names.length > 0} has={has} onAdd={onAdd} empty="Your channels have no videos yet" />}
        {tab === 'search' && (
          <div className="col gap-8">
            <div className="input-wrap">
              <Search />
              <input className="input" placeholder="Search Q-Tube videos…" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" aria-label="Search Q-Tube videos" />
            </div>
            {q.length >= 2 ? <FeedPicks key={q} q={{ query: q }} enabled has={has} onAdd={onAdd} empty="No video matches" /> : <p className="faint">Type at least two letters.</p>}
          </div>
        )}
        {tab === 'link' && <LinkPick has={has} onAdd={onAdd} />}
      </div>
    </div>
  );
}
