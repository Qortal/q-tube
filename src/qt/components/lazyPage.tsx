// Pages in files of their own, so the first one shows sooner. They are fetched quietly once the app
// is idle (preloadPages): a tap then opens them at once, like a page of the main file.
import { RotateCw } from 'lucide-react';
import { createContext, lazy, Suspense, useContext, useState, type ComponentType, type JSX } from 'react';
import { Button, EmptyState, Skeleton } from './ui';

/** While a page (or what it needs first) arrives. */
export function PageWait(): JSX.Element {
  return (
    <div className="col gap-12 mt-16" role="status" aria-label="Loading">
      <Skeleton h={28} w="min(420px, 70%)" />
      <Skeleton h={14} w="min(260px, 45%)" />
      <Skeleton h={220} r={12} />
    </div>
  );
}

const Again = createContext<() => void>(() => undefined);

/** The page's file could not be fetched, also not a second time. */
function PageMissing(): JSX.Element {
  const again = useContext(Again);
  return (
    <EmptyState icon={<RotateCw />} title="This page did not load" action={<Button onClick={again}>Try again</Button>}>
      Your node may be busy or offline.
    </EmptyState>
  );
}

const sleep = (ms: number) => new Promise<void>((done) => window.setTimeout(done, ms));
const files: (() => Promise<unknown>)[] = [];

/** The browser remembers that a file did not come and never asks for it again, unless its address is another one. */
function loadAgain<M>(e: unknown): Promise<M> {
  const url = /https?:\/\/[^\s?]+/.exec(String((e as Error)?.message))?.[0];
  if (!url) throw e;
  return import(/* @vite-ignore */ `${url}?again=${Date.now()}`) as Promise<M>;
}

/** `load` fetches the page's file, `pick` takes its component; `Wait` shows until it is there. */
export function lazyPage<M, P extends object>(load: () => Promise<M>, pick: (file: M) => ComponentType<P>, Wait: () => JSX.Element = PageWait): ComponentType<P> {
  let ready: ComponentType<P> | null = null;
  const get = async () => (ready ??= pick(await load().catch((e: unknown) => loadAgain<M>(e))));
  const waiting = () =>
    lazy<ComponentType<P>>(() =>
      get()
        .catch(() => sleep(1500).then(get))
        .then(
          (Page) => ({ default: Page }),
          () => {
            // "Try again" and the next visit ask for the file once more.
            Waiting = waiting();
            return { default: PageMissing };
          },
        ),
    );
  let Waiting = waiting();
  files.push(get);
  return function LazyPage(props: P) {
    // Fetched before: drawn at once (lazy() would show its fallback for a moment, also inside a page
    // transition). What it is stays the same while the page is open, or the page would start again.
    const page = () => ready ?? (Waiting as unknown as ComponentType<P>);
    const [Now, setNow] = useState<ComponentType<P>>(page);
    return (
      <Again.Provider value={() => setNow(page)}>
        <Suspense fallback={<Wait />}>
          <Now {...props} />
        </Suspense>
      </Again.Provider>
    );
  };
}

/** Fetches the files of all lazyPage()s, one after the other, whenever nothing else is going on. */
export async function preloadPages(): Promise<void> {
  const idle = () => new Promise<void>((go) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => go(), { timeout: 10_000 }) : window.setTimeout(go, 1000)));
  await sleep(2000);
  for (const file of files) {
    await idle();
    await file().catch(() => undefined);
  }
}
