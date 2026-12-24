import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { CategoryLight } from './components/CategoryIcon';
import { lazyPage, PageWait, preloadPages } from './components/lazyPage';
import { PlaylistEditorLazy } from './components/playlist/lazy';
import { Shell } from './components/Shell';
import { TooltipLayer } from './components/Tooltip';
import { ConfirmHost, Toasts } from './components/ui';
import { hasQortal, isGo, qr, setSavePage } from './lib/core';
import { installDragScroll } from './lib/dragScroll';
import { installVideoActions, longPressActive } from './lib/longPress';
import { startMissingDetails } from './lib/missingDetails';
import { startNotify } from './lib/notify';
import { close as closePlayer, usePlayerHost } from './lib/playerHost';
import { installTouchGestures } from './lib/touchGestures';
import { queryClient, usePlaylist, useSessionReset } from './lib/queries';
import { resumeSaves } from './lib/saves';
import { hostAtStart, href, leaveFullScreen, match, navigate, navigateFromHub, noteAndroidBack, setBackCloses, shownPage, useRoute } from './lib/router';
import { signIn } from './lib/service';
import { closeSubtitles, useManagedSubtitles } from './lib/subtitles/find';
import { closeTopLayer, setHostTheme, shownMode, useHostTheme, useSettings, useUi } from './lib/store';
import { titleKey, type TitleRef } from './lib/subscreen';
import { TITLE_SERVICES } from './lib/appLink';
import { HomePage, SubscriptionsPage } from './pages/Home';
import { PlaylistPage, WatchPage } from './pages/Watch';
// The styles of the pages below stay in the main file: loaded later, they would go over the looks' own rules.
import './styles/playlist.css';
import './styles/search-page.css';
import './styles/notify.css';
import './styles/older-genres.css';

const ChannelPage = lazyPage(() => import('./pages/Channel'), (m) => m.ChannelPage);
const OlderGenresPage = lazyPage(() => import('./pages/OlderGenres'), (m) => m.OlderGenresPage);
const SearchPage = lazyPage(() => import('./pages/Search'), (m) => m.SearchPage);
const SavedPage = lazyPage(() => import('./pages/Library'), (m) => m.SavedPage);
const HistoryPage = lazyPage(() => import('./pages/Library'), (m) => m.HistoryPage);
const MyChannelsPage = lazyPage(() => import('./pages/Channels'), (m) => m.MyChannelsPage);
const SettingsPage = lazyPage(() => import('./pages/Settings'), (m) => m.SettingsPage);
const NotificationsPage = lazyPage(() => import('./pages/Notifications'), (m) => m.NotificationsPage);
// The full pages of Home's rows (their titles open them).
const RevsPage = lazyPage(() => import('./pages/Sections'), (m) => m.RevsPage);
const TrendingPage = lazyPage(() => import('./pages/Sections'), (m) => m.TrendingPage);
const FeedPage = lazyPage(() => import('./pages/Sections'), (m) => m.FeedPage);
const ContinuePage = lazyPage(() => import('./pages/Sections'), (m) => m.ContinuePage);
const SuperlikesPage = lazyPage(() => import('./pages/Sections'), (m) => m.SuperlikesPage);

const Studio = lazy(() => import('../studio/Studio'));
const SubsManager = lazy(() => import('./components/subtitles/SubsManager'));
// Movies and TV Series (screen mode) load only when one of their pages opens.
const ScreenTitlePage = lazy(() => import('./screen/title/ScreenTitlePage'));
const ScreenPersonPage = lazy(() => import('./screen/person/ScreenPersonPage'));

/** match() that treats a badly encoded segment (a stray `%`) as no match instead of throwing. */
function tryMatch(pattern: string, path: string): Record<string, string> | null {
  try {
    return match(pattern, path);
  } catch {
    return null;
  }
}

/** `?episode=N`: a 0-based episode index, or null. */
function episodeParam(query: URLSearchParams): number | null {
  const raw = query.get('episode');
  if (raw == null || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * An old link keeps its path: only `add` joins its query, once. The host records every changed path
 * (also a replaced one), so another path would put the new page after the old one in its history,
 * and the old one would lead there again: its Back could never leave.
 */
function OldLink({ add, children }: { add: string; children: ReactNode }) {
  const [done, setDone] = useState(false);
  // `add` is empty once the query has it. A page that takes it out again later is left alone.
  if (!add && !done) setDone(true);
  useEffect(() => {
    if (add && !done) navigate(`${location.pathname.slice(href('/').length - 1)}?${add}`, { replace: true });
  }, [add, done]);
  return done || !add ? children : <PageWait />;
}

/**
 * An old playlist link that names an entry (`/playlist/<ch>/<id>/DOCUMENT/<name>/<identifier>`):
 * the playlist at that entry (`?i=<index>`), or at its start when the entry is not in it.
 */
function OldPlaylistEntry({ name, id, entryName, entryId }: { name: string; id: string; entryName: string; entryId: string }) {
  const { query } = useRoute();
  const { data: pl, isLoading } = usePlaylist(name, id);
  if (isLoading) return <PageWait />;
  const metadataId = entryId.endsWith('_metadata') ? entryId : `${entryId}_metadata`;
  const who = entryName.toLowerCase();
  const index = pl?.videos.findIndex((v) => v.name.toLowerCase() === who && (v.metadataId === metadataId || v.identifier === entryId)) ?? -1;
  return (
    <OldLink add={index > 0 && !query.has('i') ? `i=${index}` : ''}>
      <PlaylistPage key={`${name}/${id}`} name={name} id={id} />
    </OldLink>
  );
}

/** `/channel/<name>/playlists`, the old address of a channel's Playlists tab. */
function OldChannelPlaylists({ name }: { name: string }) {
  const { query } = useRoute();
  return (
    <OldLink add={query.has('tab') ? '' : 'tab=playlists'}>
      <ChannelPage key={name} name={name} />
    </OldLink>
  );
}

function Page() {
  const { path, query } = useRoute();
  let m: Record<string, string> | null;
  if ((m = match('/video/:name/:id', path) || match('/video/:name/:id/:comment', path))) return <WatchPage key={`${m.name}/${m.id}`} name={m.name} identifier={m.id} />;
  if ((m = tryMatch('/playlist/:name/:id/DOCUMENT/:entryName/:entryId', path))) return <OldPlaylistEntry key={path} name={m.name} id={m.id} entryName={m.entryName} entryId={m.entryId} />;
  if ((m = match('/playlist/:name/:id/*', path))) return <PlaylistPage key={`${m.name}/${m.id}`} name={m.name} id={m.id} />;
  if ((m = tryMatch('/channel/:name/playlists', path))) return <OldChannelPlaylists key={path} name={m.name} />;
  if ((m = tryMatch('/channel/:name/genres', path))) return <OlderGenresPage name={m.name} />;
  if ((m = match('/channel/:name/*', path))) return <ChannelPage key={m.name} name={m.name} />;
  if ((m = tryMatch('/title/:service/:name/:identifier', path)) && TITLE_SERVICES.has(m.service.toUpperCase())) {
    const ref = { service: m.service.toUpperCase(), name: m.name, identifier: m.identifier } as TitleRef;
    return (
      <Suspense fallback={<PageWait />}>
        <ScreenTitlePage key={titleKey(ref)} titleRef={ref} episode={episodeParam(query)} play={query.get('play') === '1'} />
      </Suspense>
    );
  }
  if ((m = tryMatch('/person/:name/:identifier', path)))
    return (
      <Suspense fallback={<PageWait />}>
        <ScreenPersonPage key={`p:${m.name}/${m.identifier}`} name={m.name} identifier={m.identifier} />
      </Suspense>
    );
  // Home's main feed on its own page: /feed/<mode>[/<category>].
  if ((m = tryMatch('/feed/:mode', path) || tryMatch('/feed/:mode/:cat', path))) return <FeedPage key={path} mode={m.mode} cat={m.cat ?? null} />;
  if ((m = tryMatch('/people/:displayName', path)))
    return (
      <Suspense fallback={<PageWait />}>
        <ScreenPersonPage key={`n:${m.displayName}`} displayName={m.displayName} />
      </Suspense>
    );
  switch (path) {
    case '/search':
      return <SearchPage />;
    case '/subscriptions':
      return <SubscriptionsPage />;
    case '/bookmarks':
      return <SavedPage />;
    case '/history':
      return <HistoryPage />;
    case '/settings':
      return <SettingsPage />;
    case '/notifications':
      return <NotificationsPage />;
    case '/channels':
      return <MyChannelsPage />;
    case '/revs':
      return <RevsPage />;
    case '/trending':
      return <TrendingPage />;
    case '/feed':
      return <FeedPage key={path} mode={null} cat={null} />;
    case '/continue':
      return <ContinuePage />;
    case '/superlikes':
      return <SuperlikesPage />;
    default:
      return <HomePage />;
  }
}

const PAGE = <Page />;

function useAppearance() {
  const { ui, theme, accent, reduceMotion, listMode } = useSettings();
  const host = useHostTheme((s) => s.theme);
  useEffect(() => {
    const root = document.documentElement;
    const mode = shownMode(ui, theme, host);
    root.dataset.theme = mode;
    root.dataset.uiTheme = ui;
    root.style.colorScheme = mode;
    root.style.background = '';
    document.body.style.background = '';
    root.dataset.accent = accent;
    root.dataset.motion = reduceMotion ? 'reduced' : 'full';
    root.dataset.list = listMode;
  }, [ui, theme, accent, reduceMotion, host, listMode]);
}

// A download's save is tied to the page that asked for it (Up next waits there for the host's question).
setSavePage(shownPage);

/**
 * The video in the bar while the host's list has no page before this one: the phone's Back would
 * leave Q-Tube with it still playing out of sight, so that Back closes it instead.
 */
function closeBarAtStart(): boolean {
  if (usePlayerHost.getState().place !== 'mini' || !hostAtStart()) return false;
  closePlayer();
  return true;
}

/** Messages from Qortal Hub / GO: open a path, the phone's Back, theme and language changes. */
function useHostMessages() {
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { action?: string; path?: string; theme?: string; language?: string; requestId?: unknown } | null;
      if (!d || typeof d !== 'object') return;
      if (d.action === 'NAVIGATE_TO_PATH' && typeof d.path === 'string') {
        navigateFromHub(d.path);
        window.parent.postMessage({ action: 'NAVIGATION_SUCCESS', path: d.path }, '*');
      } else if (d.action === 'ANDROID_BACK') {
        // GO asks first (see SET_BACK_HANDLER below): Back closes the menu or window on top, then
        // leaves full screen, also on the first page of GO's list, where GO would otherwise leave
        // Q-Tube with it still open.
        const taken = closeTopLayer() || leaveFullScreen() || closeBarAtStart();
        noteAndroidBack(taken);
        window.parent.postMessage({ action: 'ANDROID_BACK_RESULT', requestedHandler: 'UI', requestId: d.requestId, consumed: taken }, '*');
      } else if (d.action === 'THEME_CHANGED' && (d.theme === 'dark' || d.theme === 'light')) {
        setHostTheme(d.theme);
      } else if (d.action === 'LANGUAGE_CHANGED' && typeof d.language === 'string') {
        (window as unknown as { _qdnLang?: string })._qdnLang = d.language;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
}

function Root() {
  useAppearance();
  useHostMessages();
  useSessionReset();
  const studio = useUi((s) => s.studio);
  useEffect(() => {
    if (hasQortal()) void signIn();
    // GO sends the phone's Back here first (ANDROID_BACK); a host that does not know this says no.
    if (isGo() && hasQortal()) void qr({ action: 'SET_BACK_HANDLER', enabled: true }).catch(() => undefined);
  }, []);
  // Hold and drag any sideways row with the mouse (shelves, Revs, Super Likes, chips).
  useEffect(() => installDragScroll(), []);
  useEffect(() => void preloadPages(), []);
  // Hold a video anywhere for its menu; swipe from the left edge for the side panel, pull down to refresh.
  useEffect(() => installVideoActions(), []);
  useEffect(() => installTouchGestures({ busy: longPressActive }), []);
  useEffect(() => setBackCloses(closeTopLayer), []);
  // Likes, Super Likes, comments and replies for the account: checked while Q-Tube is shown.
  useEffect(() => startNotify(), []);
  // On a computer with its own node: the titles that node's search leaves out.
  useEffect(() => startMissingDetails(), []);
  // Downloads that were going on when Q-Tube closed go on, once the page itself has loaded.
  useEffect(() => {
    const t = window.setTimeout(() => void resumeSaves(), 2000);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <>
      <CategoryLight />
      <Shell>{PAGE}</Shell>
      <Toasts />
      <ConfirmHost />
      <TooltipLayer />
      <ManagedSubtitles />
      {studio?.kind === 'playlist' && <PlaylistEditorLazy mode={studio.mode} name={studio.name} identifier={studio.identifier} addVideo={studio.addVideo} onClose={() => useUi.getState().openStudio(null)} />}
      {studio && studio.kind !== 'playlist' && (
        <Suspense fallback={<div className="studio-loading">Opening the editor…</div>}>
          <Studio />
        </Suspense>
      )}
    </>
  );
}

/** "Subtitles for …", opened from the player's subtitle menu and from Watch → More. */
function ManagedSubtitles() {
  const video = useManagedSubtitles();
  return video ? (
    <Suspense fallback={null}>
      <SubsManager key={`${video.name}/${video.metadataId}`} video={video} onClose={closeSubtitles} />
    </Suspense>
  ) : null;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Root />
    </QueryClientProvider>
  );
}
