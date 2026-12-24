// Small entry points to the playlist editor and "Save to…": their code loads when first opened.
import { lazy, Suspense } from 'react';
import type { PlaylistEditorProps } from './PlaylistEditor';
import type { SaveMenuProps } from './SaveMenu';

const SaveMenu = lazy(() => import('./SaveMenu'));
const Editor = lazy(() => import('./PlaylistEditor'));

/** "Save to…" for one video, beside the button it opened from. */
export function SaveMenuLazy(props: SaveMenuProps) {
  return (
    <Suspense fallback={null}>
      <SaveMenu {...props} />
    </Suspense>
  );
}

/** The playlist editor, for the Studio's `kind: 'playlist'`. */
export function PlaylistEditorLazy(props: PlaylistEditorProps) {
  return (
    <Suspense fallback={<div className="studio-loading">Opening the editor…</div>}>
      <Editor {...props} />
    </Suspense>
  );
}
