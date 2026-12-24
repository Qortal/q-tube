// The publish windows and the edit and playlist editors of the original Q-Tube, loaded only when
// one is opened (the original editors bring MUI and qapp-core, which the rest of the app does not
// need). Videos are published in the app's own window, movies, TV series and trailers in the
// title window (loaded on its own); the "classic editor" link opens the original one.
import { createTheme, ThemeProvider, type Theme } from '@mui/material/styles';
import { useAtomValue, useSetAtom, type PrimitiveAtom } from 'jotai';
import { GlobalProvider, useAuth } from 'qapp-core';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import '../i18n/i18n';
import Notification from '../components/common/Notification/Notification';
import { EditVideo } from '../components/Publish/EditVideo/EditVideo';
import { PublishVideo } from '../components/Publish/PublishVideo/PublishVideo';
import { useHandleNameData } from '../hooks/useHandleNameData';
import { changeKind, type LeftForm, type PublishForms } from '../qt/components/publish/kindChange';
import { PublishFlow } from '../qt/components/publish/PublishFlow';
import { clearDrafts } from '../qt/lib/subtitles/drafts';
import { HOST } from '../qt/lib/core';
import { listingPublished } from '../qt/lib/metaDoc';
import { queryClient, useActiveName } from '../qt/lib/queries';
import { useUi, type PublishType } from '../qt/lib/store';
import { EnumTheme, themeAtom } from '../state/global/theme';
import { editVideoAtom } from '../state/publish/video';
import { darkTheme, lightTheme } from '../styles/theme';

// The editors use the app's font (Roboto is not bundled, so it fell back to a serif).
const FONT = getComputedStyle(document.documentElement).getPropertyValue('--font').trim() || 'Inter, system-ui, sans-serif';
function withFont(t: Theme): Theme {
  // Every built variant carries its own fontFamily, so each one is replaced.
  const typography: Record<string, unknown> = { fontFamily: FONT };
  for (const [k, v] of Object.entries(t.typography)) if (v && typeof v === 'object' && 'fontFamily' in v) typography[k] = { ...v, fontFamily: FONT };
  return createTheme(t, { typography });
}
const studioDark = withFont(darkTheme);
const studioLight = withFont(lightTheme);

const TitlePublish = lazy(() => import('../qt/components/publish/TitlePublish'));

function close() {
  const { studio, openStudio } = useUi.getState();
  openStudio(null);
  // Its new title, picture and text show everywhere, in place of what this device kept.
  if (studio?.kind === 'edit') void listingPublished(String(studio.video.user), String(studio.video.id));
  // New or changed videos show up without a reload.
  void queryClient.invalidateQueries({ queryKey: ['feed'] });
  void queryClient.invalidateQueries({ queryKey: ['video'] });
  void queryClient.invalidateQueries({ queryKey: ['playlists'] });
}

/** Closes the studio once an editor driven by an atom has closed itself. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function useAtomEditor(atom: PrimitiveAtom<any>, value: unknown) {
  const set = useSetAtom(atom);
  const current = useAtomValue(atom);
  const opened = useRef(false);
  useEffect(() => {
    if (value != null) set(value);
  }, [value, set]);
  useEffect(() => {
    if (current != null) opened.current = true;
    else if (opened.current) close();
  }, [current]);
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * The original editors publish as qapp-core's name, which starts as the primary name: switch it to
 * the name that owns what is edited (the video's or the playlist's), else the app's active name,
 * before an editor shows. qapp-core cannot switch to a name with `#`, `?`, `/` or `%` in it.
 *
 * Signing in puts the primary name back, and qapp-core keeps its account after the window closes:
 * so the window signs in itself (not the provider), switches after that, and is ready only while
 * qapp-core's name is the wanted one.
 */
function useClassicName(preset: string | undefined): { ready: boolean; problem: string | null; retry: () => void } {
  const studio = useUi((s) => s.studio);
  const active = useActiveName();
  const { name, isLoadingUser, authenticateUser, switchName } = useAuth();
  const target =
    studio?.kind === 'edit'
      ? text(studio.video.user)
      : studio?.kind === 'upload'
        ? (preset ?? active)
        : active;
  // null while Hub is asked for the account; false when it was declined or failed.
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let on = true;
    void authenticateUser().then((ok) => on && setSignedIn(ok === true));
    return () => {
      on = false;
    };
  }, [authenticateUser, tries]);
  useEffect(() => {
    if (!signedIn || isLoadingUser || !target || name === target) return;
    let on = true;
    switchName(target).catch(() => on && setRefused(target));
    return () => {
      on = false;
    };
  }, [signedIn, isLoadingUser, target, name, switchName, tries]);
  const retry = () => {
    setSignedIn(null);
    setRefused(null);
    setTries((n) => n + 1);
  };
  if (signedIn === false) return { ready: false, problem: `The classic editor needs your Qortal account. Allow it in ${HOST}, then try again.`, retry };
  if (signedIn && (!target || (!isLoadingUser && name === target))) return { ready: true, problem: null, retry };
  return { ready: false, problem: target && refused === target ? 'Switch not possible for this name in the classic editor.' : null, retry };
}

function Editors({ presetName }: { presetName?: string }) {
  const studio = useUi((s) => s.studio);
  const { ready, problem, retry } = useClassicName(presetName);
  useHandleNameData();
  useAtomEditor(editVideoAtom, ready && studio?.kind === 'edit' ? studio.video : null);
  return (
    <>
      <Notification />
      {!ready && !problem && (
        <div className="studio-loading" role="status">
          Opening the editor…
        </div>
      )}
      {problem && (
        <div className="pub-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
          <div className="pub classic-name" role="alertdialog" aria-modal="true" aria-labelledby="classic-name-title">
            <header className="pub-head">
              <h2 id="classic-name-title">Classic editor</h2>
            </header>
            <div className="pub-body">
              <p>{problem}</p>
            </div>
            <footer className="pub-foot end">
              <div className="pub-foot-actions">
                <button type="button" className="btn" onClick={close}>
                  Close
                </button>
                <button type="button" className="btn btn-primary" autoFocus onClick={retry}>
                  Try again
                </button>
              </div>
            </footer>
          </div>
        </div>
      )}
      {ready && studio?.kind === 'upload' && <PublishVideo autoOpen afterClose={close} />}
      <EditVideo />
    </>
  );
}

export default function Studio() {
  // Subtitle files picked in a publish window stay while it changes type, and go when it closes.
  useEffect(() => () => clearDrafts(), []);
  const studio = useUi((s) => s.studio);
  const [classic, setClassic] = useState(false);
  // The kind of publish (the Publish menu's choice, then the window's own switch) and what goes
  // along from one kind of window to the other.
  const [type, setType] = useState<PublishType>(() => (studio?.kind === 'upload' ? (studio.type ?? 'video') : 'video'));
  const [forms, setForms] = useState<PublishForms | null>(null);
  // The channel it was opened from, until another name is picked in the window.
  const [preset, setPreset] = useState(studio?.kind === 'upload' ? studio.name : undefined);
  const onNamePicked = () => setPreset(undefined);
  // Opened again for something else: start from its choice.
  const [opened, setOpened] = useState(studio);
  if (studio !== opened) {
    setOpened(studio);
    setType(studio?.kind === 'upload' ? (studio.type ?? 'video') : 'video');
    setForms(null);
    setPreset(studio?.kind === 'upload' ? studio.name : undefined);
    setClassic(false);
  }
  if (studio?.kind === 'upload' && !classic) {
    const switchTo = (t: PublishType, left: LeftForm) => {
      if (t !== 'trailer') setForms((before) => changeKind(before, left, t));
      setType(t);
    };
    const presetName = forms?.name ?? preset;
    if (type === 'video')
      return <PublishFlow presetName={presetName} forms={forms} onClose={close} onClassic={() => setClassic(true)} onNamePicked={onNamePicked} onSwitchType={switchTo} />;
    return (
      <Suspense fallback={<div className="studio-loading">Opening the editor…</div>}>
        <TitlePublish
          key={type}
          kind={type}
          presetName={presetName}
          titleRef={studio.titleRef}
          forms={forms}
          onClose={close}
          onNamePicked={onNamePicked}
          onSwitchType={switchTo}
        />
      </Suspense>
    );
  }
  return <ClassicStudio presetName={preset} />;
}

function ClassicStudio({ presetName }: { presetName?: string }) {
  const dark = document.documentElement.dataset.theme !== 'light';
  const setTheme = useSetAtom(themeAtom);
  useEffect(() => setTheme(dark ? EnumTheme.DARK : EnumTheme.LIGHT), [dark, setTheme]);
  return (
    <ThemeProvider theme={dark ? studioDark : studioLight}>
      <GlobalProvider
        config={{
          // Signed in by useClassicName, so the name it switches to stays.
          auth: { authenticateOnMount: false, balanceSetting: { interval: 120000 } },
          publicSalt: 'usVbeM9YpjGCbLrTcc78YJS0ap1AxDkHAOMZrp3+wDY=',
          appName: 'Q-Tube',
          enableGlobalVideoFeature: false,
        }}
      >
        <Editors presetName={presetName} />
      </GlobalProvider>
    </ThemeProvider>
  );
}
