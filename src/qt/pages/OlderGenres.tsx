// /channel/<name>/genres: your titles from before genres stood alone (lib/genres.ts), to give many of
// them new ones in one go. Nothing is picked for you; what you picked stays on this device until it is
// published (lib/olderGenres/).
import { Search, Tags } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ForAll } from '../components/olderGenres/ForAll';
import { PublishBar } from '../components/olderGenres/PublishBar';
import { TitleRow } from '../components/olderGenres/TitleRow';
import { LoadError } from '../components/playlist/LoadError';
import { NameSwitch } from '../components/NameSwitch';
import {
  Banner,
  Button,
  EmptyState,
  Segmented,
  Skeleton,
} from '../components/ui';
import { HOST } from '../lib/core';
import { num } from '../lib/format';
import type { GenreKind } from '../lib/genres';
import { loadKept, setPicks } from '../lib/olderGenres/kept';
import {
  asPick,
  isAsked,
  jobsOf,
  picksOf,
  wasTaken,
} from '../lib/olderGenres/picks';
import { endSeen, pageOpen, useGenreRun } from '../lib/olderGenres/run';
import { isWaiting, settle } from '../lib/olderGenres/settle';
import { needsPick, type OlderTitle } from '../lib/olderGenres/titles';
import { useOlderTitles } from '../lib/olderGenres/useOlderTitles';
import { useAccountKnown, useSession } from '../lib/queries';
import {
  cameBack,
  channelPath,
  Link,
  navigate,
  useIsShown,
} from '../lib/router';
import { norm, tokens } from '../lib/search';
import { signIn } from '../lib/service';
import { refetchShown, usePullRefresh } from '../lib/touchGestures';
import { Sentinel } from './Feed';

const KINDS = ['movie', 'series', 'video'] as const;
const LABELS = { movie: 'Movies', series: 'TV Series', video: 'Videos' };
const WORDS = { movie: 'movies', series: 'series', video: 'videos' };

/** The filters: what needs a pick, what had one clear genre already, or the name of an old genre ('' for none). */
const TODO = 'todo';
const CLEAR = 'clear';
const ROWS = 40;

interface View {
  /** Null until one is chosen: the first there is something to do for. */
  kind: GenreKind | null;
  was: string;
  search: string;
  rows: number;
  /** Just these titles, of every kind, and what they are: "Show them" was pressed. */
  only: { ids: ReadonlySet<string>; what: string } | null;
}
const START: View = {
  kind: null,
  was: TODO,
  search: '',
  rows: ROWS,
  only: null,
};
/** How each channel's page was left, for Back. */
const views = new Map<string, View>();

const inFilter = (t: OlderTitle, was: string): boolean =>
  was === CLEAR
    ? !needsPick(t)
    : needsPick(t) && (was === TODO || t.old === was);

/** The old genres among titles, the most frequent first, and those without one last. */
function oldGenres(titles: readonly OlderTitle[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const t of titles)
    if (needsPick(t)) counts.set(t.old, (counts.get(t.old) ?? 0) + 1);
  return [...counts].sort(
    ([a, m], [b, n]) =>
      Number(!a) - Number(!b) || n - m || a.localeCompare(b, 'en')
  );
}

function Waiting() {
  return (
    <div className="card flush og-list" aria-hidden="true">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="og-row">
          <Skeleton className="og-pic" h="auto" />
          <div className="og-about">
            <Skeleton w="60%" h={15} />
            <Skeleton w="40%" h={12} style={{ marginTop: 8 }} />
          </div>
          <Skeleton className="og-wait" w="70%" h={32} r={99} />
        </div>
      ))}
    </div>
  );
}

function OwnTitles({ name }: { name: string }) {
  const { listings, shows, kept, titles, unknown } = useOlderTitles(name);
  usePullRefresh(() => refetchShown('older-genres'));
  const shown = useIsShown();
  useEffect(() => {
    if (!shown) return;
    void loadKept(name).then(() => settle(name, true));
    return pageOpen(name);
  }, [shown, name]);
  // Hub may still be at what it was asked for before this page was closed.
  const waiting = Boolean(kept && isWaiting(kept));
  useEffect(() => {
    if (!shown || !waiting) return;
    const timer = setInterval(() => void settle(name), 20_000);
    return () => clearInterval(timer);
  }, [shown, waiting, name]);
  const run = useGenreRun((s) => (s.run?.name === name ? s.run : null));

  const [view, setView] = useState<View>(
    () => (cameBack() && views.get(name)) || START
  );
  useEffect(() => {
    views.set(name, view);
  }, [name, view]);
  const show = (part: Partial<View>) =>
    setView((now) => ({ ...now, rows: ROWS, ...part }));

  const pick = useCallback(
    (t: OlderTitle, genres: readonly number[]) => {
      endSeen();
      void setPicks(name, { [t.id]: asPick(t, genres) });
    },
    [name]
  );

  if (listings.isError && !listings.data)
    return (
      <LoadError
        what="Your titles could not be loaded."
        error={listings.error}
        busy={listings.isFetching}
        retry={() => void listings.refetch()}
      />
    );
  // Which series there are is known only once their playlists are read.
  const readingShows = shows.isLoading;
  const unread = shows.data?.unread ?? 0;
  if (!titles || !kept || !listings.data) return <Waiting />;
  const count = (k: GenreKind) => titles[k].filter(needsPick).length;
  if (!view.kind && !count('movie') && readingShows) return <Waiting />;

  const all = KINDS.flatMap((k) => titles[k]);
  const kind =
    view.kind ??
    KINDS.find(count) ??
    // There may be more series than could be read: that tab says so.
    (shows.isError || unread
      ? 'series'
      : (KINDS.find((k) => titles[k].length) ?? 'movie'));
  const taken = all.filter((t) => wasTaken(t, kept));
  // What did not go through the last time comes last, so it never holds up the others.
  const failed = (id: string) => Boolean(run?.end && run.problems[id]);
  const running = Boolean(run?.step);
  const asked = running ? [] : all.filter((t) => isAsked(t, kept));
  const picked = jobsOf(all, kept);
  const jobs = [
    ...picked.filter((job) => !failed(job.title.id)),
    ...picked.filter((job) => failed(job.title.id)),
  ];
  const showOnly = (list: readonly OlderTitle[], what: string) =>
    show({ only: { ids: new Set(list.map((t) => t.id)), what }, search: '' });

  const only = all.some((t) => view.only?.ids.has(t.id)) ? view.only : null;
  const old = oldGenres(titles[kind]);
  const todo = count(kind);
  const clear = titles[kind].length - todo;
  // The last title of an old genre may have got its new ones.
  const still =
    view.was === CLEAR ? clear > 0 : old.some(([o]) => o === view.was);
  const was = still ? view.was : TODO;
  const words = tokens(view.search);
  const listed = only
    ? all.filter((t) => only.ids.has(t.id))
    : titles[kind].filter((t) => inFilter(t, was));
  const list = words.length
    ? listed.filter((t) => words.every((w) => norm(t.title).includes(w)))
    : listed;
  const word = kind === 'video' ? 'category' : 'genre';
  const chip = (value: string, label: string, n: number) => (
    <button
      key={value}
      type="button"
      className="chip"
      aria-pressed={was === value}
      onClick={() => show({ kind, was: value })}
    >
      {label} <span className="og-count">{num(n)}</span>
    </button>
  );
  const bar = (
    <PublishBar
      name={name}
      jobs={jobs}
      asked={asked.length}
      showing={only !== null}
      onShow={() =>
        showOnly(
          jobs.map((job) => job.title),
          'Only what you picked'
        )
      }
    />
  );
  if (!all.length && !readingShows && !shows.isError && !unread && !unknown)
    return (
      <>
        <EmptyState icon={<Tags />} title="Every title has its own genres">
          There is nothing left to pick for {name}.
        </EmptyState>
        {bar}
      </>
    );

  const toRead = !only && kind === 'series' && !shows.data;
  return (
    <>
      {taken.length > 0 && (
        <Banner
          tone="danger"
          action={
            <Button
              size="sm"
              onClick={() => showOnly(taken, 'Only what does not open now')}
            >
              Show {taken.length === 1 ? 'it' : 'them'}
            </Button>
          }
        >
          {taken.length === 1
            ? 'One title does'
            : `${num(taken.length)} titles do`}{' '}
          not open now: the Stop in {HOST} deleted what was already sent.
          Publish {taken.length === 1 ? 'it' : 'them'} again, for a new fee.
        </Banner>
      )}
      <div className="toolbar">
        <Segmented<GenreKind | ''>
          value={only ? '' : kind}
          onChange={(k) => k && show({ kind: k, was: TODO, only: null })}
          options={KINDS.map((k) => ({
            value: k,
            label: (
              <>
                {LABELS[k]}{' '}
                <span className="og-count">
                  {k !== 'series' || shows.data
                    ? num(count(k))
                    : readingShows
                      ? '…'
                      : '?'}
                </span>
              </>
            ),
          }))}
        />
        <span className="grow" />
        <div className="input-wrap">
          <Search />
          <input
            className="input"
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            placeholder={`Search your ${only ? 'titles' : WORDS[kind]}…`}
            aria-label={`Search your ${only ? 'titles' : WORDS[kind]}`}
            value={view.search}
            onChange={(e) => show({ kind, search: e.target.value })}
          />
        </div>
      </div>
      {only ? (
        <div className="og-only">
          <span>{only.what}</span>
          <Button size="sm" onClick={() => show({ only: null })}>
            Show all titles
          </Button>
        </div>
      ) : (
        titles[kind].length > 0 && (
          <div className="chips og-old" role="group" aria-label={`Old ${word}`}>
            {chip(TODO, 'All', todo)}
            {old.map(([o, n]) => chip(o, o || `No ${word}`, n))}
            {clear > 0 && chip(CLEAR, `One ${word} already`, clear)}
          </div>
        )
      )}
      {unread > 0 && !only && kind === 'series' && (
        <Banner
          tone="info"
          action={
            <Button
              size="sm"
              loading={shows.isFetching}
              onClick={() => void shows.refetch()}
            >
              Try again
            </Button>
          }
        >
          {unread === 1
            ? 'One of your playlists'
            : `${num(unread)} of your playlists`}{' '}
          could not be read, so series without a playlist are not listed.
        </Banner>
      )}
      {toRead && shows.isError ? (
        <LoadError
          what="Your series could not be loaded."
          error={shows.error}
          busy={shows.isFetching}
          retry={() => void shows.refetch()}
        />
      ) : toRead ? (
        <Waiting />
      ) : list.length ? (
        <div className="card flush og-list">
          {list.length > 1 && !only && (
            <ForAll
              key={`${kind}/${was}/${words.join(' ')}`}
              name={name}
              kind={kind}
              titles={list}
              kept={kept}
              busy={running}
              likely={list.find((t) => t.old === was)?.halves ?? []}
              hint={
                was === CLEAR
                  ? `Added to the ${word} each has`
                  : was === TODO && !words.length && old.length > 1
                    ? `Narrow the list first: by old ${word}, or with a search`
                    : undefined
              }
            />
          )}
          <ul>
            {list.slice(0, view.rows).map((t) => (
              <TitleRow
                key={t.id}
                name={name}
                title={t}
                picks={picksOf(t, kept)}
                taken={wasTaken(t, kept)}
                asked={asked.includes(t)}
                problem={run?.problems[t.id]}
                disabled={
                  asked.includes(t) || Boolean(running && run?.ids.has(t.id))
                }
                onPick={pick}
              />
            ))}
          </ul>
          <Sentinel
            active={view.rows < list.length}
            onVisible={() => show({ rows: view.rows + ROWS })}
          />
        </div>
      ) : words.length ? (
        <EmptyState
          icon={<Search />}
          title={`No title here has “${view.search.trim()}”`}
        >
          {only || was !== TODO || clear > 0
            ? 'Only the titles of this list are searched.'
            : undefined}
        </EmptyState>
      ) : (
        <EmptyState
          icon={<Tags />}
          title={`Nothing left to pick for your ${WORDS[kind]}`}
          action={
            clear > 0 && (
              <Button onClick={() => show({ kind, was: CLEAR })}>
                Show {clear === 1 ? 'it' : 'them'}
              </Button>
            )
          }
        >
          {clear > 0 &&
            `${clear === 1 ? 'One has' : `${num(clear)} have`} one ${word} from before that still fits. You can add more to ${clear === 1 ? 'it' : 'them'}.`}
        </EmptyState>
      )}
      {unknown > 0 && !only && (
        <p className="og-unknown">
          {unknown === 1
            ? 'One more title is not listed: your node has no details of it now.'
            : `${num(unknown)} more titles are not listed: your node has no details of them now.`}
        </p>
      )}
      {bar}
    </>
  );
}

export function OlderGenresPage({ name }: { name: string }) {
  const session = useSession();
  const known = useAccountKnown();
  const own = session?.names.find(
    (n) => n.toLowerCase() === name.toLowerCase()
  );
  return (
    <div className="older-genres">
      <div className="page-head og-head">
        <div className="titles">
          <h1>Genres of your older titles</h1>
          <p>
            Every genre stands alone now, and a title can have up to 4. Pick
            what fits. Until you do, a title shows under both halves of its old
            genre.
          </p>
        </div>
        {session && own && (
          <NameSwitch
            value={own}
            names={session.names}
            primary={session.primaryName}
            heading="Titles of"
            footnote="Each of your names has titles of its own."
            onChange={(n) => navigate(channelPath(n, 'genres'))}
          />
        )}
      </div>
      {own ? (
        <OwnTitles key={own} name={own} />
      ) : !known || session?.namesUnread ? (
        <Waiting />
      ) : session ? (
        <EmptyState
          icon={<Tags />}
          title="This is not your channel"
          action={
            <Link to={channelPath(name)} className="btn">
              Open {name}
            </Link>
          }
        >
          Only its owner can change the genres of its titles.
        </EmptyState>
      ) : (
        <EmptyState
          icon={<Tags />}
          title="Sign in to see your titles"
          action={
            <Button variant="primary" onClick={() => void signIn()}>
              Sign in
            </Button>
          }
        >
          The page lists the older titles of your own names.
        </EmptyState>
      )}
    </div>
  );
}
