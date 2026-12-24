// A half-filled Movie or TV Series form, kept on this device so it can be continued later.
// Based on Subscreen src/utils/publishDraft.ts @ ee4455e, without jotai and in IndexedDB: the
// typed fields, the poster and the cast & crew; never the picked files (they cannot be read
// back), nor hover frames.
import { useCallback, useEffect, useRef, useState } from 'react';
import { idb } from './core';
import { cleanGenres, filedAs, pickedGenres, type Filed } from './genres';
import type { CreditDraft, PublishDraft } from './subscreen/types/publish';
import { isCreditRole } from './subscreen/types/title';

const SAVE_AFTER_MS = 1000;
const VERSION = 1;

export type TitleDraftKind = 'movie' | 'series';

/** What is stored: the draft without its files. */
export interface StoredTitleDraft {
  v: typeof VERSION;
  savedAt: number;
  draft: Omit<PublishDraft, 'file' | 'movieFrames' | 'episodes' | 'trailer'>;
}

export const titleDraftKey = (name: string, kind: TitleDraftKind) => `qt.publishDraft.${name}.${kind}`;

/** What the draft's movie or series is: its genres, or the one from before of the series it joins. */
export const draftFiling = (d: Pick<PublishDraft, 'kind' | 'subcategory' | 'genres'>): Filed =>
  d.genres?.length ? filedAs(d.kind, d.genres) : { category: d.kind === 'movie' ? 1 : 2, subcategory: d.subcategory };

/** Anything typed or chosen (files included), so leaving loses something. */
export function isTitleDraftDirty(d: PublishDraft): boolean {
  return Boolean(
    d.title.trim() ||
      d.description.trim() ||
      d.coverImage ||
      d.file ||
      d.episodes.length ||
      (d.credits ?? []).some((c) => c.displayName.trim()) ||
      d.trailer ||
      d.year ||
      d.subcategory ||
      d.genres?.length ||
      d.watchNext?.length
  );
}

/** Something worth offering back later (files cannot be). */
function hasText(d: Omit<PublishDraft, 'file' | 'movieFrames' | 'episodes' | 'trailer'>) {
  return Boolean(d.title.trim() || d.description.trim() || d.coverImage || d.year || d.subcategory || d.genres?.length || (d.credits ?? []).some((c) => c.displayName.trim()));
}

function strip(d: PublishDraft): StoredTitleDraft['draft'] {
  const { file: _file, movieFrames: _frames, episodes: _episodes, trailer: _trailer, ...rest } = d;
  void _file;
  void _frames;
  void _episodes;
  void _trailer;
  return {
    ...rest,
    credits: (d.credits ?? []).filter((c) => c.displayName.trim()).map(({ displayName, role, character, personRef }) => ({ displayName, role, character, personRef })),
  };
}

/** Saves now (no files). A draft nobody typed anything in (`typed`) removes the stored one. Never throws. */
export async function saveTitleDraft(name: string, kind: TitleDraftKind, d: PublishDraft, typed: PublishDraft = d): Promise<void> {
  const draft = strip(d);
  if (!hasText(strip(typed))) {
    await idb.del(titleDraftKey(name, kind));
    return;
  }
  const stored: StoredTitleDraft = { v: VERSION, savedAt: Date.now(), draft };
  await idb.set(titleDraftKey(name, kind), stored);
}

export async function clearTitleDraft(name: string, kind: TitleDraftKind): Promise<void> {
  await idb.del(titleDraftKey(name, kind));
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const refOf = (v: unknown) => {
  const r = v as { service?: unknown; name?: unknown; identifier?: unknown } | null;
  return r && typeof r === 'object' && typeof r.name === 'string' && typeof r.identifier === 'string' && typeof r.service === 'string' ? (r as { service: never; name: string; identifier: string }) : undefined;
};

/** The draft saved for this name and kind, checked field by field, or null. */
export async function readTitleDraft(name: string, kind: TitleDraftKind): Promise<StoredTitleDraft | null> {
  const raw = await idb.get<StoredTitleDraft>(titleDraftKey(name, kind));
  if (!raw || typeof raw !== 'object' || raw.v !== VERSION || !raw.draft || typeof raw.draft !== 'object') return null;
  const d = raw.draft as unknown as Record<string, unknown>;
  const credits: CreditDraft[] = Array.isArray(d.credits)
    ? (d.credits as Record<string, unknown>[])
        .filter((c) => c && typeof c.displayName === 'string' && c.displayName.trim() && isCreditRole(c.role))
        .slice(0, 200)
        .map((c) => ({
          displayName: c.displayName as string,
          role: c.role as CreditDraft['role'],
          character: typeof c.character === 'string' ? c.character : undefined,
          personRef: refOf(c.personRef) as CreditDraft['personRef'],
        }))
    : [];
  const pick = (v: unknown) => {
    const r = v as { ref?: unknown; title?: unknown } | null;
    const ref = refOf(r?.ref);
    return ref && typeof r?.title === 'string' ? { ref, title: r.title } : undefined;
  };
  const category = kind === 'movie' ? 1 : 2;
  // A draft from before may hold one of the old genres.
  const genres = [cleanGenres(d.genres, kind), pickedGenres({ category, subcategory: num(d.subcategory) })].find((g) => g.length);
  const draft: StoredTitleDraft['draft'] = {
    kind,
    title: str(d.title),
    description: str(d.description),
    category: num(d.category) ?? category,
    subcategory: genres ? undefined : num(d.subcategory),
    genres,
    year: num(d.year),
    coverImage: str(d.coverImage).startsWith('data:image/') ? str(d.coverImage) : undefined,
    credits,
    collection: kind === 'movie' ? pick(d.collection) : undefined,
    addTo: kind === 'series' ? pick(d.addTo) : undefined,
    watchNext: Array.isArray(d.watchNext) ? (d.watchNext as unknown[]).map(refOf).filter((r): r is NonNullable<typeof r> => Boolean(r)).slice(0, 2).map((r) => ({ service: 'DOCUMENT' as const, name: r.name, identifier: r.identifier })) : undefined,
  };
  return hasText(draft) ? { v: VERSION, savedAt: num(raw.savedAt) ?? 0, draft } : null;
}

/** The current draft with the stored fields put back; its files stay, and what the stored draft has nothing for. */
export function withStoredDraft(current: PublishDraft, stored: StoredTitleDraft): PublishDraft {
  const fields = Object.entries(stored.draft).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length));
  return { ...current, ...(Object.fromEntries(fields) as Partial<PublishDraft>), kind: current.kind };
}

/**
 * The draft of one window, kept under its name. A draft stored earlier is looked for when the
 * window opens and when the name changes, and stays as it is until it was answered: only then is
 * the form saved (1 s after it last changed). After a name change the form's copy moves along.
 * `typed`: the form without what the app filled in by itself, which alone is not worth keeping.
 * `goesOn`: the same form as before another kind of window took its place, so what is stored is its own.
 */
export function useStoredTitleDraft(name: string | null, kind: TitleDraftKind, draft: PublishDraft, typed: PublishDraft, enabled: boolean, goesOn = false) {
  const [found, setFound] = useState<{ name: string; draft: StoredTitleDraft | null } | null>(null);
  // The name this window's own copy is stored under, and what it holds.
  const own = useRef<{ name: string; text: string } | null>(goesOn && name ? { name, text: '' } : null);
  useEffect(() => {
    if (!enabled || !name) return;
    let on = true;
    void (own.current?.name === name ? Promise.resolve(null) : readTitleDraft(name, kind)).then((d) => on && setFound({ name, draft: d }));
    return () => {
      on = false;
    };
  }, [enabled, name, kind]);
  const offer = enabled && found && found.name === name ? found.draft : null;
  const free = enabled && found != null && found.name === name && !found.draft;

  /** Saves now, unless a stored draft waits for an answer (or was not looked for yet). */
  const save = useCallback(async () => {
    if (!free || !name || (!isTitleDraftDirty(draft) && own.current?.name !== name)) return;
    const text = JSON.stringify(strip(draft));
    const before = own.current;
    if (before?.name === name && before.text === text) return;
    own.current = { name, text };
    await saveTitleDraft(name, kind, draft, typed);
    if (before && before.name !== name) await clearTitleDraft(before.name, kind);
  }, [free, name, kind, draft, typed]);
  useEffect(() => {
    const timer = setTimeout(() => void save(), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [save]);

  /** The stored draft was put back (`keep`) or is not wanted: from here on the form is saved in its place. */
  const answer = useCallback(
    (keep: boolean) => {
      if (!keep && name) void clearTitleDraft(name, kind);
      setFound((f) => f && { ...f, draft: null });
    },
    [name, kind]
  );
  /** The form was published: its copy goes. A stored draft nobody answered stays. */
  const published = useCallback(() => {
    if (!name || offer) return;
    own.current = null;
    void clearTitleDraft(name, kind);
  }, [name, kind, offer]);
  /** The form goes on as another kind: its copy goes, unless it holds more than goes along. */
  const leave = useCallback(
    (keep: boolean) => {
      if (keep) void save();
      else if (free && name && own.current?.name === name) void clearTitleDraft(name, kind);
      own.current = null;
    },
    [save, free, name, kind]
  );
  return { offer, free, save, answer, published, leave };
}
