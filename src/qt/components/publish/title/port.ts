// The parts of the Subscreen port the Movie and TV Series forms use. The port is loaded on demand
// (see src/qt/lib/subscreen.ts), so the forms get it through one shared import() and render once
// it has arrived; after that `useTitlePort()` returns it at once.
import { useEffect, useState } from 'react';

async function load() {
  const [episodes, series, years, media, format, frames, posters, credits, people, copies, parse] = await Promise.all([
    import('../../../lib/subscreen/utils/episodeDraft'),
    import('../../../lib/subscreen/utils/seriesGroup'),
    import('../../../lib/subscreen/utils/releaseYear'),
    import('../../../lib/subscreen/utils/media'),
    import('../../../lib/subscreen/utils/videoFormat'),
    import('../../../lib/subscreen/utils/videoExtracts'),
    import('../../../lib/subscreen/utils/posterPick'),
    import('../../../lib/subscreen/utils/credits'),
    import('../../../lib/subscreen/utils/personName'),
    import('../../../lib/subscreen/utils/movieCopies'),
    import('../../../lib/subscreen/utils/qdnParse'),
  ]);
  return { episodes, series, years, media, format, frames, posters, credits, people, copies, parse };
}

export type TitlePort = Awaited<ReturnType<typeof load>>;

let loaded: TitlePort | null = null;
let loading: Promise<TitlePort> | null = null;

/** One shared import; a failed load (a chunk that did not arrive) is tried again next time. */
export function loadTitlePort(): Promise<TitlePort> {
  if (loaded) return Promise.resolve(loaded);
  return (loading ??= load().then(
    (m) => (loaded = m),
    (e) => {
      loading = null;
      throw e;
    },
  ));
}

/** The port, or null until it has loaded (then `failed` says whether the load failed). */
export function useTitlePort(): { port: TitlePort | null; failed: boolean; retry(): void } {
  const [port, setPort] = useState<TitlePort | null>(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (port) return;
    let on = true;
    loadTitlePort().then(
      (m) => on && setPort(m),
      () => on && setFailed(true),
    );
    return () => {
      on = false;
    };
  }, [port, attempt]);
  return {
    port,
    failed,
    retry: () => {
      setFailed(false);
      setAttempt((n) => n + 1);
    },
  };
}
