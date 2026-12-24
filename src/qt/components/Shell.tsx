import clsx from 'clsx';
import { ArrowLeft, ChevronLeft, ChevronRight, Clock, Compass, Film, Heart, History, LogIn, Menu as MenuIcon, Moon, PlaySquare, Settings as SettingsIcon, Sun, Tv, Upload, User } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { byVideos, useVideoCounts } from '../lib/channelStats';
import { num, qort, shortAddress } from '../lib/format';
import { useActiveName, useBalance, useFeedNames, useRecentNames, useSession, useSetActiveName } from '../lib/queries';
import { isHomeSection } from '../lib/homeSections';
import { scrollToTop } from '../lib/motion';
import { channelPath, goBack, isRootPath, KeptContext, Link, navigate, pageScroll, settleScroll, useRoute, useShownRoute, type KeptPage } from '../lib/router';
import { noNameText, signIn } from '../lib/service';
import { isTextField, shownMode, useHostTheme, useLayer, useSettings, useUi } from '../lib/store';
import { refreshPage } from '../lib/touchGestures';
import type { Session } from '../lib/types';
import { Logo } from './Logo';
import { MiniPlayer } from './MiniPlayer';
import { NameSwitch } from './NameSwitch';
import { NotificationBell } from './NotificationBell';
import { PublishMenu } from './PublishMenu';
import { RevHost } from './rev/RevHost';
import { SearchBackButton, SearchBox, SearchOpenButton } from './SearchBox';
import { Avatar, Menu, MenuItem } from './ui';

/** Without a name there is nothing to publish as. One not read yet is no reason to take Publish away: its window says so. */
const canPublish = (s: Session): boolean => s.names.length > 0 || Boolean(s.namesUnread);

/** The phone layout (drawer, bottom bar, Back in the top bar). */
const PHONE = '(max-width: 760px)';

/** A phone on its side: too wide for the phone layout, so it has the side rail. */
const SIDEWAYS = '(orientation: landscape) and (max-height: 500px)';

/**
 * A phone in the hand: the phone layout, or a phone on its side, on a touch screen. The account is
 * at the top of the side panel then (the drawer, or the rail on its side), not at the top right of
 * the bar, where the host has its own (GO's account sits right above the app, upright and on its
 * side). A narrow window with a mouse keeps it in the bar, as computers do.
 */
const HAND = matchMedia([PHONE, SIDEWAYS].flatMap((size) => [`${size} and (hover: none)`, `${size} and (pointer: coarse)`]).join(', '));
const PHONE_NOW = matchMedia(PHONE);
const onChange = (mq: MediaQueryList) => (cb: () => void) => {
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};
const onHand = onChange(HAND);
const onPhone = onChange(PHONE_NOW);
const useHand = () => useSyncExternalStore(onHand, () => HAND.matches, () => false);
const usePhone = () => useSyncExternalStore(onPhone, () => PHONE_NOW.matches, () => false);

/** Movies (`?cat=1`) and TV Series (`?cat=2`) have pages of their own under Home's path. */
const screenCat = (query: URLSearchParams) => {
  const cat = query.get('cat');
  return cat === '1' || cat === '2' ? cat : null;
};

/** The page is that channel (the route's path is decoded, the link's is encoded). */
const onChannel = (p: string, name: string) => [channelPath(name), `/channel/${name}`].some((c) => p === c || p.startsWith(c + '/'));

/** The link `to` is the page shown: the same path and the same query (Movies and TV Series are Home's path with ?cat=). */
function isPageShown(to: string, path: string, query: URLSearchParams): boolean {
  const [p, q = ''] = to.split('?');
  let at = p;
  try {
    at = decodeURIComponent(p);
  } catch {
    /* kept as it is */
  }
  return at === path && new URLSearchParams(q).toString() === query.toString();
}

/**
 * A tab clicked or tapped again on its own page: back to the top; at the top already, the page is
 * refreshed as by a pull down (a page with nothing to refresh stays as it is). A click with a
 * modifier key does what it always did.
 */
function onTabAgain(e: React.MouseEvent, to: string, path: string, query: URLSearchParams): void {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !isPageShown(to, path, query)) return;
  e.preventDefault();
  const el = pageScroll();
  if (!el) return;
  if (el.scrollTop > 0) scrollToTop(el);
  else refreshPage();
}

/** `short`: the label on phones (the tooltip keeps the full name). `match` gets the path and the query. */
function NavItem({ to, icon, label, short, exact, match }: { to: string; icon: ReactNode; label: string; short?: string; exact?: boolean; match?: (p: string, q: URLSearchParams) => boolean }) {
  const { path, query } = useRoute();
  const active = match ? match(path, query) : exact ? path === to : path === to || path.startsWith(to + '/');
  const collapsed = useUi((s) => s.railCollapsed);
  return (
    <Link
      to={to}
      className={clsx('nav-item', active && 'active')}
      aria-current={active ? 'page' : undefined}
      data-tip={collapsed ? label : undefined}
      data-tip-pos="right"
      onClick={(e) => {
        useUi.getState().setDrawer(false);
        onTabAgain(e, to, path, query);
      }}
    >
      {icon}
      <span className="label">
        {short ? (
          <>
            <span className="hide-sm">{label}</span>
            <span className="show-sm">{short}</span>
          </>
        ) : (
          label
        )}
      </span>
    </Link>
  );
}

/**
 * Your channels in the sidebar: the active name first, then the two others with the most videos (as
 * many or none: the ones used last). `others`: only your other channels (the account at the top of
 * the drawer is the way to the active one).
 */
function useSidebarNames(others = false): { shown: string[]; total: number; more: boolean } {
  const session = useSession();
  const active = useActiveName();
  const recent = useRecentNames();
  const all = session?.names ?? [];
  const videos = useVideoCounts(all, all.length > 2);
  const used = [...new Set([...recent, session?.primaryName, ...all].filter((n): n is string => Boolean(n) && all.includes(n!)))];
  const rest = byVideos(used.filter((n) => n !== active), videos);
  const mine = active && all.includes(active) ? [active] : [];
  const shown = [...(others ? [] : mine), ...rest].slice(0, 3);
  // "Your channels" when some are not listed (the one left out on purpose aside).
  return { shown, total: all.length, more: all.length > shown.length + (others ? mine.length : 0) };
}

/**
 * The account at the top of the drawer on a phone, in place of the bar's account menu: your
 * channel, the name you publish as and the switch between your names, your address, names and
 * balance (History and Settings are in the list under it). Signed out: Sign in.
 */
function DrawerAccount() {
  const session = useSession();
  const active = useActiveName();
  const recent = useRecentNames();
  const setActive = useSetActiveName();
  const { data: balance } = useBalance(Boolean(session));
  if (!session) {
    return (
      <div className="drawer-account">
        <div className="drawer-me">
          <button className="btn btn-sm drawer-signin" onClick={() => void signIn()}>
            <LogIn />
            Sign in
          </button>
        </div>
      </div>
    );
  }
  const name = active || 'Account';
  const me = (
    <>
      <Avatar name={name} size={36} />
      <span className="meta">
        <span className="name truncate">{name}</span>
        {active && <span className="sub">Your channel</span>}
      </span>
      {active && <ChevronRight className="chev" aria-hidden />}
    </>
  );
  return (
    <div className="drawer-account">
      {active ? (
        <Link to={channelPath(active)} className="drawer-me" aria-label={`Your channel: ${active}`} onClick={() => useUi.getState().setDrawer(false)}>
          {me}
        </Link>
      ) : (
        <div className="drawer-me">{me}</div>
      )}
      <div className="drawer-account-info">
        {active && session.names.length > 1 && (
          <div className="drawer-account-as">
            <span className="faint">Publishing as</span>
            <NameSwitch
              value={active}
              names={session.names}
              primary={session.primaryName}
              recent={recent}
              heading="Publishing as"
              onChange={(n) => {
                try {
                  setActive(n);
                } catch {
                  /* not one of this account's names: the name stays */
                }
              }}
            />
          </div>
        )}
        <div className="faint mono drawer-account-address">{shortAddress(session.address)}</div>
        <div className="muted">
          {noNameText(`${session.names.length} name${session.names.length === 1 ? '' : 's'}`)} · {qort(balance ?? null)}
        </div>
      </div>
    </div>
  );
}

/** The account at the top of the side rail on a phone on its side: its avatar opens the account
 *  menu beside the rail. Signed out: Sign in. */
function RailAccount() {
  const session = useSession();
  return (
    <div className="rail-account">
      {session ? (
        <AccountMenu align="left" />
      ) : (
        <button className="icon-btn" onClick={() => void signIn()} aria-label="Sign in" data-tip="Sign in" data-tip-pos="right">
          <LogIn />
        </button>
      )}
    </div>
  );
}

function Sidebar() {
  const collapsed = useUi((s) => s.railCollapsed);
  const setCollapsed = useUi((s) => s.setRailCollapsed);
  const { names } = useFeedNames();
  const { path } = useRoute();
  const hand = useHand();
  const phone = usePhone();
  // A phone in the hand: the account heads the drawer (upright) or the rail (on its side).
  const drawerAccount = hand && phone;
  const own = useSidebarNames(drawerAccount);
  return (
    <aside className="sidebar" id="qt-drawer">
      {drawerAccount ? (
        <DrawerAccount />
      ) : (
        <Link
          to="/"
          className="brand"
          style={{ textDecoration: 'none', color: 'inherit' }}
          onClick={() => useUi.getState().setDrawer(false)}
        >
          <Logo className="brand-logo" />
          <div className="brand-text">
            <div className="brand-name">
              Q-<b>Tube</b>
            </div>
          </div>
        </Link>
      )}
      {hand && !phone && <RailAccount />}
      <button className="collapse-btn" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
        {collapsed ? <ChevronRight /> : <ChevronLeft />}
      </button>
      <nav className="nav">
        <div className="nav-group" style={{ marginTop: 4 }}>
          <NavItem to="/" icon={<Compass />} label="Home" match={(p, q) => (p === '/' && !screenCat(q)) || p === '/search' || isHomeSection(p)} />
          <NavItem to="/?cat=1" icon={<Film />} label="Movies" match={(p, q) => p === '/' && screenCat(q) === '1'} />
          <NavItem to="/?cat=2" icon={<Tv />} label="TV Series" match={(p, q) => p === '/' && screenCat(q) === '2'} />
          <NavItem to="/subscriptions" icon={<Heart />} label="Subscriptions" short="Subs" />
        </div>
        <div className="nav-group">
          <div className="nav-group-label">You</div>
          <NavItem to="/history" icon={<History />} label="History" />
          <NavItem to="/bookmarks" icon={<Clock />} label="Saved" />
          {own.shown.map((n) => (
            <NavItem key={n} to={channelPath(n)} icon={<Avatar name={n} size={22} />} label={n} match={(p) => onChannel(p, n)} />
          ))}
          {own.more && <NavItem to="/channels" icon={<User />} label={`Your channels (${own.total})`} />}
        </div>
        {names.length > 0 && (
          <div className="nav-group nav-subs">
            <div className="nav-group-label">
              <span className="hide-sm">Subscriptions</span>
              <span className="show-sm">Subs</span>
            </div>
            {names.slice(0, 12).map((n) => (
              <NavItem key={n} to={channelPath(n)} icon={<Avatar name={n} size={22} />} label={n} match={(p) => onChannel(p, n)} />
            ))}
            {names.length > 12 && (
              <Link to="/subscriptions" className="nav-item faint" onClick={() => useUi.getState().setDrawer(false)}>
                <span className="label">+ {num(names.length - 12)} more</span>
              </Link>
            )}
          </div>
        )}
        <div className="nav-group">
          <NavItem to="/settings" icon={<SettingsIcon />} label="Settings" />
        </div>
      </nav>
      {path !== '/settings' && <div className="sidebar-foot faint" style={{ fontSize: 11.5, padding: '10px 18px' }}>Q-Tube · Qortal Data Network</div>}
    </aside>
  );
}

function ThemeToggle() {
  const settings = useSettings();
  const host = useHostTheme((s) => s.theme);
  const dark = shownMode(settings.ui, settings.theme, host) === 'dark';
  const flip = () => {
    if (settings.ui === 'black') settings.update({ ui: 'white' });
    else if (settings.ui === 'white') settings.update({ ui: 'black' });
    else settings.update({ theme: dark ? 'light' : 'dark' });
  };
  return (
    <button className="icon-btn hide-sm" aria-label="Toggle theme" data-tip={dark ? 'Light theme' : 'Dark theme'} onClick={flip}>
      {dark ? <Sun /> : <Moon />}
    </button>
  );
}

/**
 * "Publishing as [name]" in the account menu. The name list opens in its own layer (a popover, or
 * a sheet on phones) outside the menu, so while the menu is open a tap in that layer must not count
 * as a tap outside the menu. Its trigger joins the menu's arrow keys.
 */
function MenuNameSwitch({ onPicked }: { onPicked: () => void }) {
  const session = useSession();
  const active = useActiveName();
  const recent = useRecentNames();
  const setActive = useSetActiveName();
  const wrap = useRef<HTMLSpanElement>(null);
  // Mounted only while the account menu is open.
  useEffect(() => {
    const guard = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('.nameswitch-pop, .modal-backdrop')) e.stopPropagation();
    };
    window.addEventListener('pointerdown', guard, true);
    return () => window.removeEventListener('pointerdown', guard, true);
  }, []);
  useEffect(() => {
    const b = wrap.current?.querySelector('button.nameswitch');
    if (!b) return;
    b.setAttribute('role', 'menuitem');
    b.setAttribute('tabindex', '-1');
  });
  // On phones the list is a sheet, in a layer under the menu's: the menu steps out of its way while
  // it is open (not shown, but still there: the list is its child and gives the focus back to it).
  useEffect(() => {
    const b = wrap.current?.querySelector('button.nameswitch');
    const menu = b?.closest<HTMLElement>('.menu');
    if (!b || !menu) return;
    const mo = new MutationObserver(() => {
      const aside = b.getAttribute('aria-expanded') === 'true' && matchMedia(PHONE).matches;
      menu.style.opacity = aside ? '0' : '';
      menu.style.pointerEvents = aside ? 'none' : '';
    });
    mo.observe(b, { attributes: true, attributeFilter: ['aria-expanded'] });
    return () => mo.disconnect();
  }, []);
  if (!session || !active) return null;
  return (
    <span ref={wrap} className="account-nameswitch">
      <NameSwitch
        value={active}
        names={session.names}
        primary={session.primaryName}
        recent={recent}
        heading="Publishing as"
        onChange={(n) => {
          try {
            setActive(n);
          } catch {
            return;
          }
          onPicked();
        }}
      />
    </span>
  );
}

/** The account's menu on its avatar: the name you publish as and the switch between your names,
 *  your address, names and balance, then Your channel, History and Settings. */
function AccountMenu({ align }: { align?: 'left' | 'right' }) {
  const session = useSession();
  const active = useActiveName();
  const { data: balance } = useBalance(Boolean(session));
  if (!session) return null;
  const name = active || 'Account';
  return (
    <Menu
      align={align}
      trigger={(toggle) => (
        <button className="account-btn" onClick={toggle} aria-label={active ? `Account: publishing as ${active}` : 'Account'}>
          <Avatar name={name} size={32} />
        </button>
      )}
    >
      {(close) => (
        <>
          <div role="none" style={{ padding: '8px 10px 10px', minWidth: 240, maxWidth: 300 }}>
            {active ? (
              <>
                <div className="faint" style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                  Publishing as
                </div>
                <MenuNameSwitch onPicked={close} />
              </>
            ) : (
              <div style={{ fontWeight: 650 }}>{name}</div>
            )}
            <div className="faint mono mt-4" style={{ fontSize: 11.5 }}>
              {shortAddress(session.address)}
            </div>
            <div className="muted mt-4" style={{ fontSize: 12.5 }}>
              {noNameText(`${session.names.length} name${session.names.length === 1 ? '' : 's'}`)} · {qort(balance ?? null)}
            </div>
          </div>
          <div className="menu-sep" role="separator" />
          {active && (
            <MenuItem
              icon={<PlaySquare />}
              onClick={() => {
                close();
                navigate(channelPath(active));
              }}
            >
              Your channel
            </MenuItem>
          )}
          <MenuItem
            icon={<History />}
            onClick={() => {
              close();
              navigate('/history');
            }}
          >
            History
          </MenuItem>
          <MenuItem
            icon={<SettingsIcon />}
            onClick={() => {
              close();
              navigate('/settings');
            }}
          >
            Settings
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

function AccountButton() {
  const session = useSession();
  // A phone in the hand has the account at the top of the drawer or the side rail.
  const hand = useHand();
  if (!session) {
    if (hand) return null;
    return (
      <button className="btn btn-sm" onClick={() => void signIn()} aria-label="Sign in">
        <LogIn />
        <span className="hide-sm">Sign in</span>
      </button>
    );
  }
  return (
    <>
      {/* Not on phones: the bottom bar has Publish in the middle. */}
      {canPublish(session) && (
        <div className="topbar-publish">
          <PublishMenu
            trigger={(toggle, open) => (
              <button className="btn btn-primary btn-sm" onClick={toggle} aria-label="Publish" aria-haspopup="menu" aria-expanded={open}>
                <Upload />
                <span className="hide-sm">Publish</span>
              </button>
            )}
          />
        </div>
      )}
      <NotificationBell />
      {!hand && <AccountMenu />}
    </>
  );
}

function Topbar() {
  const { path } = useRoute();
  const drawer = useUi((s) => s.drawer);
  // The search field, its phone screen and the buttons that open and close it are in SearchBox;
  // search.css decides what shows, so the bar keeps no search state.
  return (
    <header className="topbar">
      <SearchBackButton />
      {/* Phones: the bottom-bar pages show the menu, every other page a way back (the host has none there). */}
      {!isRootPath(path) && (
        <button className="icon-btn topbar-back" aria-label="Back" onClick={() => goBack()}>
          <ArrowLeft />
        </button>
      )}
      <button className="icon-btn hamburger" aria-label="Menu" aria-expanded={drawer} aria-controls="qt-drawer" onClick={() => useUi.getState().setDrawer(true)}>
        <MenuIcon />
      </button>
      <Link to="/" className="topbar-logo" aria-label="Q-Tube home">
        <Logo />
      </Link>
      <SearchBox />
      <div className="actions">
        <SearchOpenButton />
        <ThemeToggle />
        <AccountButton />
      </div>
    </header>
  );
}

function BottomNav() {
  const { path, query } = useRoute();
  const session = useSession();
  const item = (to: string, icon: ReactNode, label: string, active: boolean, fullName?: string) => (
    <Link
      to={to}
      className={clsx('bn-item', active && 'active')}
      aria-label={fullName}
      aria-current={active ? 'page' : undefined}
      onClick={(e) => onTabAgain(e, to, path, query)}
    >
      {icon}
      <span>{label}</span>
    </Link>
  );
  return (
    <nav className="bottom-nav" aria-label="Main">
      {item('/', <Compass />, 'Home', (path === '/' && !screenCat(query)) || path === '/search' || isHomeSection(path))}
      {/* Short on the phone bar; screen readers still hear the full name. */}
      {item('/subscriptions', <Heart />, 'Subs', path === '/subscriptions', 'Subscriptions')}
      {session && canPublish(session) ? (
        <PublishMenu
          up
          trigger={(toggle, open) => (
            <button className="bn-item bn-upload" onClick={toggle} aria-label="Publish" aria-haspopup="menu" aria-expanded={open}>
              <Upload />
            </button>
          )}
        />
      ) : null}
      {item('/bookmarks', <Clock />, 'Saved', path === '/bookmarks')}
      {item('/history', <History />, 'History', path === '/history')}
    </nav>
  );
}

const closeDrawer = () => useUi.getState().setDrawer(false);

/** Focus to `prefer` if it is shown, otherwise to the first top-bar button shown (Back on a page that has one). */
function focusTopbar(prefer?: HTMLElement | null) {
  const shown = (el: HTMLElement | null | undefined) => Boolean(el?.isConnected && el.getClientRects().length && !el.closest('#qt-drawer'));
  const target = shown(prefer) ? prefer : [...document.querySelectorAll<HTMLElement>('.topbar .icon-btn')].find(shown);
  target?.focus({ preventScroll: true });
}

/**
 * Focus came back from the closed drawer, and a drawer link changes the page only a moment later
 * (view transition): on the new page the button that got focus may be gone (Back takes the menu
 * button's place). Until the next tap or key, the next page change checks that once.
 */
let refocusOnPage = false;
function endRefocus() {
  refocusOnPage = false;
  removeEventListener('pointerdown', endRefocus, true);
  removeEventListener('keydown', endRefocus, true);
}
function startRefocus() {
  endRefocus();
  refocusOnPage = true;
  addEventListener('pointerdown', endRefocus, true);
  addEventListener('keydown', endRefocus, true);
}
/** The new page is in the DOM: if focus was lost with the old one, the top bar takes it. */
function refocusAfterPageChange() {
  if (!refocusOnPage) return;
  endRefocus();
  const at = document.activeElement;
  if (!at || at === document.body || !at.getClientRects().length) focusTopbar();
}

/**
 * The phone drawer as a dialog: the page behind can't be reached (taps, Tab, TalkBack), focus
 * goes into it, Escape closes it, and focus comes back to the top bar, also after a drawer link
 * or a tap on the scrim. Widening the window past the phone layout closes it, so the page can
 * never stay blocked on a wide screen.
 */
function useDrawer(drawer: boolean, nav: number) {
  useLayer(drawer, closeDrawer);
  useEffect(() => {
    if (!drawer) return;
    const phone = matchMedia(PHONE);
    if (!phone.matches) return closeDrawer();
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const behind = [...document.querySelectorAll<HTMLElement>('.shell > .main, .mini-player')];
    behind.forEach((el) => (el.inert = true));
    const raf = requestAnimationFrame(() => document.querySelector<HTMLElement>('#qt-drawer .nav-item')?.focus({ preventScroll: true }));
    const onChange = () => !phone.matches && closeDrawer();
    phone.addEventListener('change', onChange);
    return () => {
      cancelAnimationFrame(raf);
      phone.removeEventListener('change', onChange);
      behind.forEach((el) => (el.inert = false));
      // Focus was in the drawer, or a tap on the scrim left it on the page itself (body).
      const at = document.activeElement;
      if (at && at !== document.body && !at.closest('#qt-drawer')) return;
      // The menu button, or on a new page the first top-bar button shown (Back).
      focusTopbar(before);
      startRefocus();
    };
  }, [drawer]);
  useLayoutEffect(() => refocusAfterPageChange(), [nav]);
}

/**
 * Phones: <html class="kb-open"> while the on-screen keyboard is up, that is a text field has
 * focus and the frame got shorter (GO resizes the app's frame for the keyboard). The bottom bar
 * then makes room. --vvh / --vvt: the visible height and top, for sheets above the keyboard.
 * kb-sheet as well on a phone-sized frame (narrow, or short with the keyboard down: a phone on
 * its side): dialogs then take the whole frame. A tablet keeps its centred dialog.
 */
function useKeyboardOpen() {
  useEffect(() => {
    const root = document.documentElement;
    const touch = matchMedia('(hover: none), (pointer: coarse)');
    const vv = window.visualViewport;
    let width = innerWidth;
    let tallest = 0;
    let timer = 0;
    const sync = () => {
      const h = Math.min(innerHeight, vv?.height ?? innerHeight);
      if (innerWidth !== width) {
        width = innerWidth; // turned or split: a new baseline
        tallest = h;
      }
      tallest = Math.max(tallest, h);
      const open = touch.matches && isTextField(document.activeElement) && h < tallest - 120;
      root.classList.toggle('kb-open', open);
      root.classList.toggle('kb-sheet', open && (width <= 760 || tallest <= 500));
      root.style.setProperty('--vvh', `${Math.round(h)}px`);
      root.style.setProperty('--vvt', `${Math.round(vv?.offsetTop ?? 0)}px`);
    };
    const later = () => {
      clearTimeout(timer);
      timer = window.setTimeout(sync, 0);
    };
    window.addEventListener('resize', sync);
    vv?.addEventListener('resize', sync);
    vv?.addEventListener('scroll', sync);
    // A tap moves the focus at its mouse down, which comes once the finger has lifted, together with
    // its mouse up and click: the bottom bar coming back right then would be under that mouse up and
    // take the tap (with the keyboard up, a button just above it). After them.
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    sync();
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', sync);
      vv?.removeEventListener('resize', sync);
      vv?.removeEventListener('scroll', sync);
      document.removeEventListener('focusin', later);
      document.removeEventListener('focusout', later);
      root.classList.remove('kb-open', 'kb-sheet');
    };
  }, []);
}

function PageBox({ children }: { children: ReactNode }) {
  const { path } = useRoute();
  const full = path.startsWith('/video/') || path.startsWith('/playlist/');
  return <div className={clsx('page', full && 'full')}>{children}</div>;
}

const MOUSE = matchMedia('(any-pointer: fine)');

/**
 * A page and its own scroll position. `kept`: it waits under the video (router.tsx), and
 * minimize.ts shows it behind the finger. It takes no pointer (layout.css), so a finger or a click
 * always reaches the video's page; `inert` (for the Tab key) would cost a phone a new style for the
 * whole page at each change.
 */
const PageLayer = memo(function PageLayer({ kept, children }: { kept: KeptPage | null; children: ReactNode }) {
  return (
    <div className="page-scroll" data-kept={kept ? '' : undefined} aria-hidden={kept ? true : undefined} inert={kept !== null && MOUSE.matches}>
      <KeptContext.Provider value={kept}>
        <PageBox>{children}</PageBox>
      </KeptContext.Provider>
    </div>
  );
});

/** `children`: the page for the address (the same element every time, so that a kept page is left alone). */
export function Shell({ children }: { children: ReactNode }) {
  const collapsed = useUi((s) => s.railCollapsed);
  const drawer = useUi((s) => s.drawer);
  const { nav, layer, kept, steps } = useShownRoute();
  // The new page is in the DOM: it opens at the top, or where it was left (Back, the host's back/forward).
  // After the page's own effects, so Home's move to the top for Movies does not undo a step's spot.
  useLayoutEffect(() => settleScroll(pageScroll()), [nav, steps]);
  // A page change closes the phone drawer (the host can change the page under it).
  useEffect(() => {
    if (useUi.getState().drawer) closeDrawer();
  }, [nav]);
  useDrawer(drawer, nav);
  useKeyboardOpen();
  return (
    <div className={clsx('shell', collapsed && 'collapsed', drawer && 'mobile-open')}>
      <Sidebar />
      {drawer && <div className="mobile-scrim" onClick={closeDrawer} />}
      <div className="main">
        <Topbar />
        <div className="page-stack">
          {kept && (
            <PageLayer key={kept.layer} kept={kept}>
              {children}
            </PageLayer>
          )}
          <PageLayer key={layer} kept={null}>
            {children}
          </PageLayer>
        </div>
        <BottomNav />
      </div>
      <MiniPlayer />
      <RevHost />
    </div>
  );
}
