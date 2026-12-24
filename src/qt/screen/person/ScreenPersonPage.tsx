// The page of an actor, director or anyone else credited: portrait, profile and roles, what they
// are best known for, every movie and series that credits them by role, and who they often work
// with. The data is Subscreen's (B.7); personLoad.ts puts it together piece by piece, so each part
// shows as soon as it is known and nothing waits for the rest.
import { Film as FilmIcon, RotateCw, UserRoundX } from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore, type JSX } from 'react';
import { Button, Segmented, Skeleton } from '../../components/ui';
import { navigate, Link, useIsShown } from '../../lib/router';
import { useRatingIndex } from '../../lib/screenQueries';
import { CATEGORY_MOVIES, CATEGORY_SERIES, screenPersonPath, type CreditRole, type RatingSummary } from '../../lib/subscreen';
import { samePublisher } from '../../lib/subscreen/utils/publishers';
import { forgetCatalogSearches } from '../../lib/subscreen/utils/qdn';
import { refetchShown, usePullRefresh } from '../../lib/touchGestures';
import { PosterCardSkeleton, progressFor, ratingFor, useProgressMap } from '../shared';
import { FilmCard, FilmFeature, FilmFeatureSkeleton } from './FilmCard';
import { partIn } from './films';
import { PersonHead } from './PersonHead';
import { personLinkProps } from './personLink';
import { KNOWN, personLoad, type Coworker, type Film } from './personLoad';
import { Portrait } from './Portrait';
import { useWash } from './softPicture';
import '../../styles/screen.css';
import '../../styles/screen-person.css';
import { useHiddenNames } from '../../lib/hidden';

/** What they did, as the heading over those titles. */
const DID: Record<CreditRole, string> = {
  director: 'Directed',
  actor: 'Acted in',
  writer: 'Wrote',
  producer: 'Produced',
  composer: 'Music',
  cinematographer: 'Cinematography',
  editor: 'Edited',
};

/** So few titles get a card each that says more (their roles are on it). */
const FEW = 2;

type Kind = 'all' | 'movies' | 'series';

const scoreOf = (f: Film, ratings: Map<string, RatingSummary> | undefined): RatingSummary | undefined => ratingFor(ratings, f.ref) ?? (f.score ? { average: f.score[0], count: f.score[1] } : undefined);

/** Titles of hidden channels stay out, as everywhere. */
function useShown(films: Film[]): Film[] {
  const hidden = useHiddenNames();
  return useMemo(() => (hidden.length ? films.filter((f) => !hidden.some((h) => samePublisher(h, f.ref.name))) : films), [films, hidden]);
}

export default function ScreenPersonPage({ name, identifier, displayName }: { name?: string; identifier?: string; displayName?: string }): JSX.Element {
  const load = useMemo(() => personLoad({ name, identifier, displayName }), [name, identifier, displayName]);
  const view = useSyncExternalStore(load.subscribe, load.get);
  // The person's data is personLoad's own; the queries here are the scores and the posters.
  usePullRefresh(() => {
    forgetCatalogSearches();
    return Promise.all([load.refresh(), refetchShown('scr')]);
  });
  const ratings = useRatingIndex(view.state === 'found');
  const progress = useProgressMap();
  const films = useShown(view.films);
  const [kind, setKind] = useState<Kind>('all');

  const scores = ratings.data ?? (ratings.isError ? null : undefined);
  useEffect(() => {
    if (scores !== undefined) load.setRatings(scores);
  }, [scores, load, view.settled]);

  const shown = useIsShown();
  useEffect(() => {
    if (!shown) return;
    if (view.name) document.title = `${view.name} · Q-Tube`;
    return () => {
      document.title = 'Q-Tube';
    };
  }, [view.name, shown]);

  const find = (key: string | null) => films.find((f) => f.key === key);
  const known = view.known.flatMap((key) => find(key) ?? []);
  const wash = useWash([...new Set([find(view.best), ...known, ...films])].flatMap((f) => f ?? []));

  const movies = films.filter((f) => f.category === CATEGORY_MOVIES).length;
  const series = films.filter((f) => f.category === CATEGORY_SERIES).length;
  const both = movies > 0 && series > 0;
  const listed = both && kind !== 'all' ? films.filter((f) => f.category === (kind === 'movies' ? CATEGORY_MOVIES : CATEGORY_SERIES)) : films;
  // Still looking for the first titles (or their credits are named but not read yet).
  const loading = !view.late && view.state !== 'failed' && (!view.listed || (!films.length && view.coming > 0));

  const start = loading && !view.listed && !films.length;

  if (view.state === 'unknown' || (view.state === 'failed' && !films.length && !view.bio)) return <Nobody name={view.name ?? displayName ?? ''} failed={view.state === 'failed'} onRetry={load.retry} />;

  return (
    <div className="prs" data-person-page={view.name ?? ''}>
      <PersonHead view={view} films={films} wash={wash} loading={loading || (films.length > 0 && !view.settled)} />

      {/* The first moment, before it is known how many titles there are, has this row's shape too. */}
      {(known.length > 0 || view.knownWait || start) && (
        <section className="prs-section prs-known" aria-label={start ? undefined : 'Known for'} aria-hidden={start || undefined}>
          <h2 className="prs-heading">{start ? <Skeleton w={120} h={25} /> : 'Known for'}</h2>
          <div className="scr-row-track prs-known-track">
            {known.length ? known.map((f) => <FilmCard key={f.key} film={f} rating={scoreOf(f, ratings.data)} progress={progressFor(progress, f.ref)} />) : Array.from({ length: KNOWN }, (_, i) => <PosterCardSkeleton key={i} />)}
          </div>
        </section>
      )}

      <section className="prs-section prs-films" aria-label="Movies and series" hidden={start}>
        {loading && !films.length ? (
          <>
            <h2 className="prs-heading">Movies and series</h2>
            {view.listed && view.coming <= FEW ? (
              <div className="prs-features">
                {Array.from({ length: view.coming }, (_, i) => (
                  <FilmFeatureSkeleton key={i} />
                ))}
              </div>
            ) : (
              <div className="scr-grid prs-grid">
                {Array.from({ length: 6 }, (_, i) => (
                  <PosterCardSkeleton key={i} />
                ))}
              </div>
            )}
          </>
        ) : films.length ? (
          <>
            <Titles
              films={listed}
              few={films.length + (view.settled ? 0 : view.coming) <= FEW}
              card={(f, role) => (
                <FilmCard
                  key={f.key}
                  film={f}
                  rating={scoreOf(f, ratings.data)}
                  progress={progressFor(progress, f.ref)}
                  part={!role ? partIn(f) : role === 'actor' && f.character ? `as ${f.character}` : undefined}
                />
              )}
              feature={(f) => <FilmFeature key={f.key} film={f} rating={scoreOf(f, ratings.data)} part={partIn(f)} />}
              filter={
                both ? (
                  <Segmented
                    value={kind}
                    onChange={setKind}
                    options={[
                      { value: 'all', label: 'All' },
                      { value: 'movies', label: 'Movies' },
                      { value: 'series', label: 'Series' },
                    ]}
                  />
                ) : null
              }
            />
            {view.settled && view.coming > 0 && (
              <p className="prs-coming">
                {view.coming === 1 ? 'One more title' : `${view.coming} more titles`} {view.outOfReach ? 'cannot be loaded by your node right now.' : `${view.coming === 1 ? 'is' : 'are'} on the way to your node.`}
              </p>
            )}
            {view.hidden > 0 && (
              <Button className="prs-more" onClick={load.more} loading={!view.settled}>
                {view.settled ? `Show ${Math.min(view.hidden, 12)} more` : 'Loading'}
              </Button>
            )}
          </>
        ) : view.late || view.state !== 'found' ? null : (
          <div className="prs-none">
            <FilmIcon aria-hidden="true" />
            <p>No movies or series here name {view.name} yet.</p>
            <Button size="sm" onClick={() => navigate('/?cat=1')}>
              Browse movies
            </Button>
          </div>
        )}
        {(view.late || view.state === 'failed') && (
          <div className="prs-late" role="status">
            <span>{films.length ? 'Your node has not answered for the rest yet.' : 'Your node has not answered yet. The titles show here as soon as it does.'}</span>
            <Button size="sm" icon={<RotateCw />} onClick={load.retry}>
              Try again
            </Button>
          </div>
        )}
      </section>

      {view.settled && <With people={view.coworkers} />}

      <span className="sr-only" role="status" data-busy={loading || !view.settled || undefined}>
        {loading ? `Loading ${view.name ?? ''}` : ''}
      </span>
    </div>
  );
}

function heading(films: Film[]): string {
  const series = films.filter((f) => f.category === CATEGORY_SERIES).length;
  return series === films.length ? 'Series' : series ? 'Movies and series' : films.length === 1 ? 'Movie' : 'Movies';
}

/**
 * All titles, newest first; under a heading for each role when there is more than one. A few titles
 * in which they did everything (directed, wrote and acted) are one list, with that on each card,
 * instead of the same posters three times.
 */
function Titles({ films, few, card, feature, filter }: { films: Film[]; few: boolean; card: (f: Film, role: CreditRole | null) => JSX.Element; feature: (f: Film) => JSX.Element; filter: JSX.Element | null }) {
  const groups = useMemo(() => {
    const roles = [...new Set(films.flatMap((f) => f.roles))].map((role) => ({ role, films: films.filter((f) => f.roles.includes(role)) }));
    return roles.sort((a, b) => b.films.length - a.films.length);
  }, [films]);
  const cards = groups.reduce((n, g) => n + g.films.length, 0);
  const several = !few && groups.length > 1 && (films.length > 8 || cards <= films.length * 1.5);
  const shown: { role: CreditRole | null; films: Film[] }[] = several ? groups : [{ role: groups.length > 1 ? null : groups[0]?.role, films }];
  return (
    <>
      <div className="prs-bar">
        <h2 className="prs-heading">
          {heading(films)}
          {films.length > 1 && <span className="prs-count">{films.length}</span>}
        </h2>
        {filter}
      </div>
      {few ? (
        <div className="prs-features">{films.map(feature)}</div>
      ) : (
        shown.map((g) => (
          <div key={g.role ?? 'all'} className="prs-group" data-role={g.role ?? undefined}>
            {several && g.role && (
              <h3 className="prs-role-heading">
                {DID[g.role]}
                <span className="prs-count">{g.films.length}</span>
              </h3>
            )}
            <div className="scr-grid prs-grid">{g.films.map((f) => card(f, g.role))}</div>
          </div>
        ))
      )}
    </>
  );
}

function With({ people }: { people: Coworker[] }) {
  if (!people.length) return null;
  return (
    <section className="prs-section prs-with" aria-label="Often works with">
      <h2 className="prs-heading">Often works with</h2>
      <div className="scr-row-track prs-with-track">
        {people.map((p) => (
          <Link key={p.displayName} to={screenPersonPath(p)} className="prs-mate" title={p.displayName} {...personLinkProps(p)}>
            <Portrait name={p.displayName} shape="round" />
            <span className="prs-mate-name">{p.displayName}</span>
            <span className="prs-mate-sub">{p.titles} titles together</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function Nobody({ name, failed, onRetry }: { name: string; failed: boolean; onRetry: () => void }) {
  return (
    <div className="prs">
      <div className="prs-nobody">
        <UserRoundX aria-hidden="true" />
        <h1>{name || 'This person'}</h1>
        <p role="status">{failed ? 'Your node did not answer, so their page could not be loaded.' : 'No movie or series here names them, and they have no profile on Qortal yet.'}</p>
        <div className="prs-nobody-actions">
          <Button variant={failed ? 'primary' : 'secondary'} icon={<RotateCw />} onClick={onRetry}>
            Try again
          </Button>
          <Button icon={<FilmIcon />} onClick={() => navigate('/?cat=1')}>
            Movies
          </Button>
        </div>
      </div>
    </div>
  );
}
