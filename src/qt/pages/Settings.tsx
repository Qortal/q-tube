import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Download, Eye, EyeOff, History, Info, LayoutList, Palette, PlayCircle, RefreshCw, Trash2, User } from 'lucide-react';
import { clear, createStore } from 'idb-keyval';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { SubsFileButtons, SyncSettings } from '../components/SyncStatus';
import { Avatar, Button, Segmented, Switch } from '../components/ui';
import { shortAddress } from '../lib/format';
import { useActiveName, useSession } from '../lib/queries';
import { showChannel } from '../lib/hidden';
import { cameBack, channelPath, Link, pageScroll, useRoute } from '../lib/router';
import { forgetSearch, setKeepSearches, setNodeSuggest, useKeepSearches, useNodeSuggest } from '../lib/search';
import { noNameText, removeHistory, signIn } from '../lib/service';
import { APP_VERSION, CHANGELOG } from '../lib/changelog';
import { HOST } from '../lib/core';
import { anyKindOn } from '../lib/notify';
import { confirmDialog, isHubDecline, shownMode, toast, useHostTheme, useSettings, type Accent, type DownloadKind, type ListMode, type Settings, type ThemePref, type UiTheme } from '../lib/store';

// The subtitle settings load with the page's other on-demand parts, not with the app.
const SubsSettings = lazy(() => import('../components/subtitles/SubsSettings'));
// The player's keys and gestures, the same window as Shift+? on the player, when it is opened.
const PlayerKeys = lazy(() => import('../components/PlayerKeys'));

const ACCENTS: { id: Accent; color: string; label: string }[] = [
  { id: 'theme', color: 'var(--theme-accent)', label: 'The look’s own colour' },
  { id: 'red', color: '#ff2e55', label: 'Q-Tube red' },
  { id: 'violet', color: '#8b6cff', label: 'Violet' },
  { id: 'blue', color: '#4f7dff', label: 'Blue' },
  { id: 'teal', color: '#16b8a6', label: 'Teal' },
  { id: 'amber', color: '#e99a1c', label: 'Amber' },
];

const LOOKS: { id: UiTheme; label: string; hint: string; dark: [string, string, string]; light: [string, string, string] }[] = [
  { id: 'lite', label: 'Q-Tube Lite', hint: 'Plain and fast, lists first', dark: ['#181818', '#212121', '#e53935'], light: ['#ffffff', '#f2f2f2', '#cc0000'] },
  { id: 'hub30', label: 'Q-Tube Premium', hint: `Matches ${HOST}`, dark: ['#0e0f14', '#1d1f27', '#84aff0'], light: ['#eee7dc', '#f6f2ea', '#2a56a5'] },
  { id: 'hub20', label: 'Q-Tube Classic', hint: 'The original Q-Tube', dark: ['#0c0c10', '#2e2e2e', '#90caf9'], light: ['#f5f7fa', '#ffffff', '#1976d2'] },
  { id: 'black', label: 'Black', hint: 'True black, dark only', dark: ['#000000', '#16181c', '#1d9bf0'], light: ['#000000', '#16181c', '#1d9bf0'] },
  { id: 'white', label: 'White', hint: 'Clean white, light only', dark: ['#ffffff', '#f4f4f4', '#111111'], light: ['#ffffff', '#f4f4f4', '#111111'] },
];

function LookPicker() {
  const s = useSettings();
  const host = useHostTheme((h) => h.theme);
  return (
    <div className="look-grid" role="radiogroup" aria-label="Look">
      {LOOKS.map((l) => {
        const [bg, card, accent] = l[shownMode(l.id, s.theme, host)];
        return (
          <button key={l.id} role="radio" aria-checked={s.ui === l.id} className="look" onClick={() => s.update({ ui: l.id })}>
            <span className="look-preview" style={{ background: bg }}>
              <span style={{ background: card }} />
              <span style={{ background: card }} />
              <i style={{ background: accent }} />
            </span>
            <span className="look-label">{l.label}</span>
            <span className="faint look-hint">{l.hint}</span>
          </button>
        );
      })}
    </div>
  );
}

function Row({ title, hint, children }: { title: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="settings-row">
      <div className="grow">
        <div className="settings-title">{title}</div>
        {hint && <div className="faint settings-hint">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

/** The player's gestures and keys: press and hold for 2×, pull up while scrubbing, the keys (also on a phone, which has no Shift+?). */
function PlayerKeysRow({ step }: { step: number }) {
  const [open, setOpen] = useState(false);
  return (
    <Row title="Player gestures and keys" hint="Hold the video for 2×, pull up while dragging the seek bar to seek finer, and every key.">
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Show
      </Button>
      {open && (
        <Suspense fallback={null}>
          <PlayerKeys step={step} gestures={matchMedia('(hover: none), (pointer: coarse)').matches} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </Row>
  );
}

/**
 * Scrolls the page so `el` is at its top, and keeps it there while what is above it loads (the
 * subtitle settings), until the page is scrolled by hand or for 2 s. Returns the stop.
 */
function scrollToTop(el: HTMLElement | null): (() => void) | undefined {
  const sc = pageScroll();
  if (!el || !sc) return;
  const set = () => {
    const top = sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 12;
    if (Math.abs(sc.scrollTop - top) > 1) sc.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
  };
  set();
  if (typeof ResizeObserver !== 'function') return;
  const ro = new ResizeObserver(set);
  ro.observe(sc.firstElementChild ?? el);
  const byHand = ['touchstart', 'wheel', 'keydown', 'pointerdown'] as const;
  const stop = () => {
    ro.disconnect();
    window.clearTimeout(timer);
    byHand.forEach((t) => sc.removeEventListener(t, stop));
  };
  const timer = window.setTimeout(stop, 2000);
  byHand.forEach((t) => sc.addEventListener(t, stop, { passive: true }));
  return stop;
}

/** A card a link elsewhere opens Settings at (`?show=`); Back to it keeps the spot it had. */
function useOpenedAt(what: string) {
  // A new object with each step, so the same link pressed again scrolls there again.
  const { query } = useRoute();
  const show = query.get('show') === what;
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (show && !cameBack()) return scrollToTop(card.current);
  }, [show, query]);
  return card;
}

/**
 * Hidden channels: each name opens its channel page, which says it is hidden; Show again brings it
 * back with the same message as everywhere else. A "Hidden channels" link elsewhere opens Settings
 * here (lib/hidden.ts HIDDEN_CHANNELS_PATH).
 */
function HiddenChannels() {
  const hidden = useSettings((s) => s.hidden);
  const card = useOpenedAt('hidden');
  return (
    <section className="card settings-card" id="hidden-channels" ref={card}>
      <h3>
        <EyeOff /> Hidden channels
      </h3>
      {!hidden.length ? (
        <div className="faint">None. Use “Hide this channel” on a channel’s page, under a video or in a Rev’s menu to stop seeing a channel’s videos, Revs, playlists and comments.</div>
      ) : (
        <>
          <div className="faint settings-hint">Their videos, Revs, playlists and comments show nowhere in Q-Tube on this device. A name opens its page.</div>
          {hidden.map((n) => (
            <div key={n} className="settings-row">
              <Link to={channelPath(n)} className="grow truncate settings-title">
                {n}
              </Link>
              <Button size="sm" icon={<Eye />} aria-label={`Show ${n} again`} onClick={() => showChannel(n)}>
                Show again
              </Button>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

/** What Hub shows while Q-Tube is closed, by the kinds that are on (lib/notifyRules.ts hubItems). */
function hubHint(s: Pick<Settings, 'notifyComments' | 'notifyReplies'>): string {
  return [
    `Comments, replies, mentions and Super Likes show on your computer or phone even when Q-Tube is closed. ${HOST} asks you once.`,
    s.notifyComments !== s.notifyReplies ? `${HOST} cannot tell comments from replies, so it shows them only while both are on.` : '',
    'Likes, replies on your Revs and answers to your Rev replies show only here.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Likes, Super Likes, comments, replies and mentions: which ones the bell tells about, and Hub's own notifications. */
function NotifySettings() {
  const s = useSettings();
  const card = useOpenedAt('notifications');
  const session = useSession();
  // Asking never shows anything; an older Hub does not answer, and the switch stays away.
  const hub = useQuery({ queryKey: ['notify-hub-support'], queryFn: () => import('../lib/notifyHub').then((m) => m.hubSupport()), staleTime: Infinity, retry: false });
  const setHub = async (on: boolean) => {
    const m = await import('../lib/notifyHub');
    if (!on) {
      s.update({ notifyHub: false });
      await m.hubTurnOff().catch(() => undefined);
      return;
    }
    try {
      if (!(await m.hubTurnOn())) return;
      s.update({ notifyHub: true });
      await hub.refetch();
    } catch (e) {
      if (!isHubDecline(e)) toast.fail('Could not turn on notifications', e);
    }
  };
  return (
    <section className="card settings-card" ref={card}>
      <h3>
        <Bell /> Notifications
      </h3>
      <Row title="Likes" hint="When someone likes one of your videos or video Revs. Photo Revs show only in Torq, and so do their likes and replies.">
        <Switch checked={s.notifyLikes} onChange={(notifyLikes) => s.update({ notifyLikes })} label="Notify about likes" />
      </Row>
      <Row title="Super Likes" hint="With the QORT and the message. Only Super Likes that were paid are shown.">
        <Switch checked={s.notifySuperLikes} onChange={(notifySuperLikes) => s.update({ notifySuperLikes })} label="Notify about Super Likes" />
      </Row>
      <Row title="Comments" hint="On your videos, movies, series and video Revs, and on your posts in Torq.">
        <Switch checked={s.notifyComments} onChange={(notifyComments) => s.update({ notifyComments })} label="Notify about comments" />
      </Row>
      <Row title="Replies" hint="When someone answers one of your comments, Super Likes or Rev replies.">
        <Switch checked={s.notifyReplies} onChange={(notifyReplies) => s.update({ notifyReplies })} label="Notify about replies" />
      </Row>
      <Row title="Mentions" hint="When a comment names you with @, in Q-Tube, Torq or another app that writes comments the same way. Not for @ in posts or Rev captions.">
        <Switch checked={s.notifyMentions} onChange={(notifyMentions) => s.update({ notifyMentions })} label="Notify about mentions" />
      </Row>
      {hub.data?.supported && (
        <Row title={`Notifications from ${HOST}`} hint={hubHint(s)}>
          <Switch checked={s.notifyHub && hub.data.allowed} disabled={!session?.names.length || !anyKindOn(s)} onChange={(on) => void setHub(on)} label={`Notifications from ${HOST}`} />
        </Row>
      )}
      <div className="faint settings-hint">Kept on this device: what you mark read here stays new on your other ones.</div>
    </section>
  );
}

export function SettingsPage() {
  const s = useSettings();
  const session = useSession();
  const active = useActiveName();
  const qc = useQueryClient();
  const keepSearches = useKeepSearches();
  const nodeSuggest = useNodeSuggest();
  return (
    <div className="settings-page">
      <div className="page-head">
        <div className="titles">
          <h1>Settings</h1>
          <p>Saved on this device. Subscriptions also follow your account.</p>
        </div>
      </div>

      <section className="card settings-card">
        <h3>
          <User /> Account
        </h3>
        {session ? (
          <>
            <Row title={active || noNameText('No name yet')} hint={[shortAddress(session.address), session.namesUnread ? '' : `${session.names.length} name${session.names.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}>
              {active && (
                <Link to={channelPath(active)} className="btn btn-sm">
                  <Avatar name={active} size={20} /> Your channel
                </Link>
              )}
            </Row>
            {active && (
              <Row title="Genres of your older titles" hint="Every genre stands alone now, and a title can have up to 4. Pick new ones for many titles in one go.">
                <Link to={channelPath(active, 'genres')} className="btn btn-sm">
                  Open
                </Link>
              </Row>
            )}
          </>
        ) : (
          <Row title="Not signed in" hint="Sign in to like, comment, publish and keep your subscriptions per account.">
            <Button size="sm" variant="primary" onClick={() => void signIn()}>
              Sign in
            </Button>
          </Row>
        )}
      </section>

      <section className="card settings-card">
        <h3>
          <RefreshCw /> Subscriptions on all your devices
        </h3>
        <SyncSettings />
        <SubsFileButtons />
      </section>

      <section className="card settings-card">
        <h3>
          <Palette /> Appearance
        </h3>
        <LookPicker />
        {s.ui === 'black' || s.ui === 'white' ? (
          // One look in its two modes, as with the button in the top bar. What the other looks use stays as it was.
          <Row title="Light or dark" hint="Black is the dark one, White the light one.">
            <Segmented<ThemePref>
              value={s.ui === 'black' ? 'dark' : 'light'}
              onChange={(mode) => s.update({ ui: mode === 'dark' ? 'black' : 'white' })}
              options={[
                { value: 'dark', label: 'Dark' },
                { value: 'light', label: 'Light' },
              ]}
            />
          </Row>
        ) : (
          <Row title="Light or dark" hint={`Auto follows ${HOST}.`}>
            <Segmented<ThemePref>
              value={s.theme}
              onChange={(theme) => s.update({ theme })}
              options={[
                { value: 'auto', label: 'Auto' },
                { value: 'dark', label: 'Dark' },
                { value: 'light', label: 'Light' },
              ]}
            />
          </Row>
        )}
        <Row title="Accent colour">
          <div className="row gap-8">
            {ACCENTS.map((a) => (
              <button key={a.id} className="swatch" style={{ background: a.color }} aria-label={a.label} aria-pressed={s.accent === a.id} data-tip={a.label} onClick={() => s.update({ accent: a.id })} />
            ))}
          </div>
        </Row>
        <Row title="Reduce motion" hint="No page animations or growing thumbnails.">
          <Switch checked={s.reduceMotion} onChange={(reduceMotion) => s.update({ reduceMotion })} label="Reduce motion" />
        </Row>
      </section>

      <section className="card settings-card">
        <h3>
          <PlayCircle /> Video and audio
        </h3>
        <Row title="Start videos automatically" hint="As soon as your node has them.">
          <Switch checked={s.autoplay} onChange={(autoplay) => s.update({ autoplay })} label="Autoplay" />
        </Row>
        <Row title="Play the next video" hint="When a video ends, the next one starts after a short countdown.">
          <Switch checked={s.autoplayNext} onChange={(autoplayNext) => s.update({ autoplayNext })} label="Autoplay next" />
        </Row>
        <Row title="Resume playback" hint="Start where you stopped last time.">
          <Switch checked={s.resume} onChange={(resume) => s.update({ resume })} label="Resume playback" />
        </Row>
        <Row title="Skip forward and back" hint="Double-tap the sides of the video, j / l, or the media keys.">
          <Segmented<string>
            value={String(s.seekStep)}
            onChange={(v) => s.update({ seekStep: Number(v) })}
            options={['5', '10', '15', '30'].map((v) => ({ value: v, label: `${v} s` }))}
          />
        </Row>
        <Row title="Theater mode" hint="Wide player on big screens (t).">
          <Switch checked={s.theater} onChange={(theater) => s.update({ theater })} label="Theater mode" />
        </Row>
        <PlayerKeysRow step={s.seekStep} />
      </section>

      <Suspense fallback={null}>
        <SubsSettings />
      </Suspense>

      <section className="card settings-card">
        <h3>
          <Download /> Downloads
        </h3>
        <Row title="The Download button saves" hint="Audio only is an .m4a file with the video's own sound (no re-encoding), for videos in MP4.">
          <Segmented<DownloadKind>
            value={s.download}
            onChange={(download) => s.update({ download })}
            options={[
              { value: 'ask', label: 'Ask' },
              { value: 'video', label: 'Video' },
              { value: 'audio', label: 'Audio' },
            ]}
          />
        </Row>
      </section>

      <section className="card settings-card">
        <h3>
          <LayoutList /> Content
        </h3>
        <Row title="Video lists" hint="Rows show the thumbnail beside the title; auto uses rows on phones in the Q-Tube Lite look.">
          <Segmented<ListMode>
            value={s.listMode}
            onChange={(listMode) => s.update({ listMode })}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'list', label: 'Rows' },
              { value: 'grid', label: 'Grid' },
            ]}
          />
        </Row>
        <Row title="Revs at the top of Home" hint="Without them there, Show Revs is the last card of the first row, and a channel's Revs still open from the ring around its picture and from its page.">
          <Switch checked={s.homeRevs} onChange={(homeRevs) => s.update({ homeRevs })} label="Revs at the top of Home" />
        </Row>
        <Row title="Show comments">
          <Switch checked={s.showComments} onChange={(showComments) => s.update({ showComments })} label="Show comments" />
        </Row>
        <Row title="Show “Up next”" hint="The list beside or under the video.">
          <Switch checked={s.showUpNext} onChange={(showUpNext) => s.update({ showUpNext })} label="Show up next" />
        </Row>
        <Row title="Open descriptions in full">
          <Switch checked={s.expandDescription} onChange={(expandDescription) => s.update({ expandDescription })} label="Open descriptions in full" />
        </Row>
      </section>

      <NotifySettings />

      <section className="card settings-card">
        <h3>
          <History /> History
        </h3>
        <Row title="Keep a watch history" hint="On this device: Continue watching and resume use it.">
          <Switch checked={s.keepHistory} onChange={(keepHistory) => s.update({ keepHistory })} label="Keep a watch history" />
        </Row>
        <Row
          title="Recommendations from my history"
          hint="For you and Up next learn from what you watch. Worked out on this device only: nothing about it is published or sent to the node. Off: only your subscriptions and what other viewers liked count."
        >
          <Switch checked={s.personalRecs && s.keepHistory} disabled={!s.keepHistory} onChange={(personalRecs) => s.update({ personalRecs })} label="Recommendations from my history" />
        </Row>
        <Row title="Clear watch history">
          <Button
            size="sm"
            onClick={async () => {
              const { ok } = await confirmDialog({ title: 'Clear your watch history?', body: 'Continue watching and resume points on this device are removed.', confirmLabel: 'Clear', tone: 'danger' });
              if (!ok) return;
              await removeHistory('all');
              void qc.invalidateQueries({ queryKey: ['history'] });
              toast.success('Watch history cleared');
            }}
          >
            Clear
          </Button>
        </Row>
        <Row title="Remember my searches" hint="Only on this device, under the search box.">
          <Switch checked={keepSearches} onChange={setKeepSearches} label="Remember my searches" />
        </Row>
        <Row title="Suggestions from the node while typing" hint="Off: suggestions come only from this device; the node is asked only when you search.">
          <Switch checked={nodeSuggest} onChange={setNodeSuggest} label="Suggestions from the node while typing" />
        </Row>
        <Row title="Clear search history">
          <Button
            size="sm"
            onClick={async () => {
              const { ok } = await confirmDialog({ title: 'Clear your search history?', body: 'Recent searches on this device are removed.', confirmLabel: 'Clear', tone: 'danger' });
              if (!ok) return;
              forgetSearch('all');
              toast.success('Search history cleared');
            }}
          >
            Clear
          </Button>
        </Row>
      </section>

      <HiddenChannels />

      <section className="card settings-card">
        <h3>
          <Trash2 /> Storage
        </h3>
        <Row title="Clear cached thumbnails and details" hint="Q-Tube keeps video details, thumbnails and checked Super Like payments to load fast. Your history and lists stay.">
          <Button
            size="sm"
            onClick={async () => {
              await clear(createStore('qtube-cache-v2', 'kv'));
              qc.clear();
              toast.success('Cache cleared');
            }}
          >
            Clear cache
          </Button>
        </Row>
      </section>

      <section className="card settings-card">
        <h3>
          <Info /> About
        </h3>
        <Row title={`Q-Tube ${APP_VERSION}`} hint="Videos on the Qortal Data Network. Compatible with every Q-Tube video, playlist, like, comment and Super Like." />
        <details className="changelog">
          <summary>What’s new</summary>
          {CHANGELOG.map((c) => (
            <div key={c.version} className="changelog-entry">
              <div className="settings-title">
                {c.version} <span className="faint">· {c.date}</span>
              </div>
              {c.parts.map((part) => (
                <section key={part.title}>
                  <h4>{part.title}</h4>
                  <ul>
                    {part.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          ))}
        </details>
      </section>
    </div>
  );
}
