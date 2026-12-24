# Subscreen data port: notes for keeping it in step

Internal notes, not shown in the app.

- **Source:** Subscreen `master` @ `ee4455e` (v1.1.6), the files under its `src/` with the same sub-paths here.
- **Header:** every ported file starts with `// Ported from Subscreen src/<path> @ ee4455e; keep in step with it.`
- **Loaded lazily.** Nothing outside `src/qt/lib/subscreen/**` and `src/qt/screen/**` may import `subscreen/utils/*`
  statically, except `subscreen/utils/hash` and `subscreen/utils/ratingFormat` (ESLint `@typescript-eslint/no-restricted-imports`
  in `eslint.config.js`; `import type`, `subscreen/types/*` and `subscreen/constants/*` stay allowed). Everything else goes
  through the facade `src/qt/lib/subscreen.ts` (dynamic `import()`), and React code through `src/qt/lib/screenQueries.ts`.
- **Imports allowed in the port:** files inside `subscreen/**`, `../../core` (Q-Tube's tiny static `core.ts`: `isGo` and
  `answerSearch` in `qdn.ts`, `qr` in `rating.ts`), `../../missingDetails` (`useMissingDetails` in `qdn.ts`), `../core`
  (`toBase64` in `qapp.ts`), and packages Q-Tube already
  has (`compressorjs`, `dompurify`, `short-unique-id`, and `import type` from `qapp-core`).

## Syncing with a newer Subscreen

1. For every file marked "verbatim" below: copy the new Subscreen file over the port, keeping the header line.
2. For the adapted files: copy, then apply the listed changes again (they are small and listed line by line).
3. Check: the verbatim files must equal Subscreen's after the header line is stripped:

```sh
S=<Subscreen checkout>; Q=<Q-Tube>/src/qt/lib/subscreen
for f in constants/qdn constants/categories utils/hash utils/async utils/releaseYear utils/media utils/posterPick \
  utils/seriesGroup utils/searchRank utils/playable utils/movieCopies utils/personName utils/peopleBrowse \
  utils/catalogCache utils/trailer utils/seriesBundle utils/videoFormat utils/videoExtracts utils/html \
  utils/publishBatches utils/ratingCache utils/titleOwnership utils/credits utils/names utils/watchHistory; do
  diff <(tail -n +2 "$Q/$f.ts") <(git -C "$S" show <commit>:src/$f.ts) >/dev/null || echo "differs: $f"
done
```

4. Update the commit in every header line and in this file.

## Files

### Verbatim (no change apart from the header line)

`constants/qdn.ts`, `constants/categories.ts`, `utils/hash.ts`, `async.ts`, `releaseYear.ts`, `media.ts`, `posterPick.ts`,
`seriesGroup.ts`, `searchRank.ts`, `playable.ts`, `movieCopies.ts`, `personName.ts`, `peopleBrowse.ts`, `catalogCache.ts`,
`trailer.ts`, `seriesBundle.ts`, `videoFormat.ts`, `videoExtracts.ts`, `html.ts`, `publishBatches.ts`, `ratingCache.ts`,
`titleOwnership.ts`, `credits.ts`, `names.ts`, `watchHistory.ts`.

- `watchHistory.ts` imports `titlePath` from the rewritten `qortalLinks.ts`; the import line itself is unchanged.
- `names.ts` and `watchHistory.ts` hold Subscreen storage keys (`subscreen.preferredName.*`, `subscreen.watchHistory.v1*`).
  Q-Tube never calls the functions that read or write them (see "Storage keys").

### Adapted (line numbers: Subscreen's original → the port, header line included)

**`types/title.ts`**
- after L1: `import type { WatchNextRef } from '../utils/qdnParse';` (type-only, so the cycle with qdnParse.ts is erased).
- `CatalogItem` (after L85): `watchNext?: WatchNextRef[]` with a doc comment.
- `VideoMetadataDocument` (after L113): `watchNext?: WatchNextRef[]` with a doc comment.

**`types/publish.ts`** (new): the exported types of Subscreen `src/hooks/usePublishTitle.ts` L70-135 only
(`EpisodeDraft`, `CreditDraft`, `PublishDraft`, `PublishResult`, `PartialPublish`, `PublishPlan`), with type imports
instead of the hook's value imports. Added: `PublishDraft.watchNext?: WatchNextRef[]`. Nothing that runs (no jotai, no hooks).

**`utils/qdnParse.ts`**
- after L45: `WatchNextRef`, `WATCH_NEXT_MAX` and `parseWatchNext` exactly as spec B.5 (identical to Subscreen 1.2's copy).
- `parseVideoDocument`, after L106 (`doc.videoCodec`): `const wn = parseWatchNext(value.watchNext); if (wn.length) doc.watchNext = wn;`
  (no `self`: the parser does not know the listing's own ref).

**`utils/qdn.ts`**
- after L1: `import { answerSearch, isGo, type SearchRow } from '../../core';` and
  `import { useMissingDetails } from '../../missingDetails';`
- L245 `searchResourcesHttp`: only makes the address now and asks `answerSearch(address, askNode)`, which adds the
  listings the node's own search leaves out (`lib/missingDetails.ts`); a failure is `{ reachable: false, hits: [] }` as
  before. Its old body, with the cache and the shared requests, is `searchNode(url)`; `askNode` throws when that was not
  reachable.
- Whole lists: before `searchCategoryPages` (L534) `WHOLE_LIST_PAGE = 500` and `WHOLE_LIST_MAX_PAGES = 40`, now the
  defaults of its `pageSize` and `maxPages`; its first page is asked for alone, then three at a time.
  `groupSeriesFromQdn` (L2084) reads the episodes (80 × 6), the series' playlists (40 × 8) and the movies (100 × 20)
  with these defaults, and `listAllMovies` (L1542), `searchPublisherResources` (L1816) and `loadLiveTitleKeys` (L3275),
  each 100 × `PUBLISHER_MAX_PAGES`, use the same two. L1814 `PUBLISHER_MAX_PAGES` is gone. The second search of
  `searchPublisherResources`, all a publisher has of a service, stays at 2,000 rows (4 pages). `WHOLE_LIST_PAGE` is
  exported: `screen/browse/seriesFirstPaint.ts` asks for the same first page as `groupSeriesFromQdn`.
- After L2134 `groupedSeriesInflight`: `useMissingDetails.subscribe(…)` makes the groups old and lets go of the ones being
  made when more listings are known that the node's own search leaves out. `collectGroupedSeries` (L2150) does not keep
  groups made before that (`v` changed meanwhile), and its `finally` clears `groupedSeriesInflight` only if it is still its own.
- L243 `searchLimit = createLimiter(4)` → `createLimiter(isGo() ? 2 : 3)`.
- L585-586 `BODY_CACHE_MAX = 150`, `BODY_CACHE_CHARS = 24_000_000` → `isGo() ? 60 : 150`, `isGo() ? 4_000_000 : 24_000_000`.
- L592 `bodyLimit = createLimiter(5)` → `createLimiter(isGo() ? 3 : 5)`.
- `fromVideoDocument`, after L827: `watchNext` = the document's picks minus the item itself, set only when non-empty.
  The same lines as Subscreen 1.2 (`feature/qtube-sync`, commit 6b17755): picks are listing ids (`…_metadata`), so for a
  VIDEO ref (episodes and collection members built from playlists) the item's own id is `` `${meta.identifier}_metadata` ``:
  `` const self = meta.service === 'VIDEO' ? `${meta.identifier}_metadata` : meta.identifier; `` and the filter drops
  `p.name.toLowerCase() === meta.name.toLowerCase() && p.identifier === self`.
- L948 `MOVED_KEY` `'subscreen.moved.v1'` → `'qt.subscreen.moved.v1'`.
- L2132 on: the grouped series are kept in IndexedDB (`utils/keptLists.ts`, new), not sessionStorage, where they never
  fitted. `loadStoredSeriesGroups()` reads the last visit's groups once; only the browse list shows them
  (`shownGroupedSeries()`), `peekGroupedSeries()` still gives groups scanned in this visit only.
- L2750 `scoreFromRatingHit` and L2760 `ratingHitCleared`: `export` added (the facade's rating index uses them).
- L3452 `loadPersonByName(displayName)` → `loadPersonByName(displayName, o: { scanAll?: boolean } = {})`; after the
  query search (L3457) `if (o.scanAll === false) return null;`, so the no-argument `searchPeople()` scan and the
  `loadCreditRoles()` fallback run only when `o.scanAll !== false`.
- L3544 `loadFilmography(person)` → `loadFilmography(person, o: { maxTitles?: number; scanAll?: boolean } = {})`;
  L3576 the `loadAllCreditRecords()` fallback also needs `o.scanAll !== false`; L3588 `titleRefs` is cut to
  `o.maxTitles` (`.slice(0, o.maxTitles)`) before the `loadTitle` loop.
- Defaults keep Subscreen's behaviour everywhere.
- Deleted titles (Q-Tube's own record, `lib/gone.ts`): after `deletedRefs` (L594) a `GoneHooks` interface,
  `goneHooks` and `setGoneHooks(hooks)`, which the facade calls once the port loads. `searchResourcesHttp` hands
  every answer's rows to `goneHooks.rows`; `fetchResource` tells `goneHooks.deleted(service, name, identifier)`
  of a body that is a tombstone, and `markResourceDeleted` does too; `isDeletedResource(ref)` is also true when
  `goneHooks.isGone(name, identifier)` says so. The four `deletedRefs.has(catalogKey(item))` checks
  (`dedupeCatalog`, `collectGroupedSeries`, `loadStoredSeriesGroups`, `hydrateCatalogItem`) call
  `isDeletedResource(item.ref)` instead (the same key, plus the hook). Without hooks nothing changes.
  `dropDeletedTitles()` (after `setGoneHooks`) drops what `isDeletedResource` says from the per-tab catalog
  session (`patchCatalogSession`) and the grouped series (`groupedSeriesCache`, stored again); the facade calls
  it when Q-Tube finds a video or title deleted.

**`utils/catalogBrowse.ts`**: L82-84 `export` added to `LENGTHS`, `PROGRESS`, `MIN_RATINGS`.

**`utils/episodeDraft.ts`**: L1 `import type { EpisodeDraft } from '../hooks/usePublishTitle'` → `from '../types/publish'`.

**`utils/publishers.ts`**: L5-6 `export { publisherPath } from './qortalLinks';` (and its blank line) removed.

**`utils/qortalLinks.ts`** (rewritten; same export names):
- `titlePath(ref)` → `/title/<service>/<enc name>/<enc identifier>` (the same path as `screenTitlePath` in the facade;
  Q-Tube's screen-mode route).
- `personPath(displayName)` → `/people/<enc displayName>`.
- `publisherPath(name)` → `/channel/<enc name>` (Q-Tube's channel page).
- `qortalAppLink(path)` → the plain string `qortal://APP/Q-Tube<path>` instead of qapp-core's `createQortalLink`.
- `titleQortalLink`, `publisherQortalLink`, `personQortalLink`, `copyText`: Subscreen's code.
- Imports: only `encodePathPart` from `./html` (no qapp-core, no `APP_NAME`, no `personNameKey`).

**`utils/rating.ts`**
- L1 `import { objectToBase64 } from 'qapp-core'` → `import { qr } from '../../core'` + `import { objectToBase64 } from '../qapp'`.
- `RATING_MAX`, `RATING_GOLD`, `RATING_GOLD_FILL`, `RATING_WORDS`, `formatAverage`, `applyScore` moved to
  `ratingFormat.ts` (L7-9, L15-28, L41-58 removed) and re-exported from there; `RATING_MAX` and `RATING_WORDS` are
  also imported for `clampScore`/`ratingLabel`.
- `publishRating` (L78-88): `qortalRequest(...)` → Q-Tube's `qr(...)` (which throws on Hub's `{ error }` answers and on a
  decline). The check after it throws on a text answer or no answer; any other answer counts as confirmed
  (Subscreen threw on any non-object answer, which would also reject a plain `true`).

**`utils/ratingFormat.ts`** (new, no imports): copies of `RATING_MAX`, `RATING_GOLD`, `RATING_GOLD_FILL`, `RATING_WORDS`,
`formatAverage`, `applyScore` from Subscreen `rating.ts`. `applyScore` takes and returns a structural
`{ average; count; userScore? }` (the same shape as `RatingSummary`), so the file needs no import.

**`utils/titleEdit.ts`, `utils/creditPeople.ts`**: L1 `objectToBase64` from `'../qapp'` instead of `'qapp-core'`.

**`utils/tips.ts`** (reading and verification only)
- Removed `publishTipRecord` (L209-256) and `findSentPayment` (L173-207) and what only they used: the imports of
  `objectToBase64` (qapp-core), `ShortUniqueId`, `buildCommentResource` (`./comments`, not ported) and
  `invalidateQdnSearches`; the `uid` instance (L11); the `PAYMENT_*` constants (L143-147) and `paymentSearches` (L155-171).
- Kept: `formatTipAmount`, `TitleTip`, `nameOwner`, `verifiedTip`, `loadTitleTips`, `sentSignature`, `TIP_COMMENT_MAX`.

**`utils/demoStore.ts`** (partial stub)
- Real: `listDemoRatings`, `upsertDemoRating`, `removeDemoRating` under the key `qt.subscreen.demo.ratings`
  (`loadRatingSummary` reconciles a fresh rating through them for 30 min; `saveLocalRating` = `upsertDemoRating`).
  `listDemoRatings` no longer runs Subscreen's showcase-seed clean-up (it wrote `subscreen.demo.*` keys).
- Stubs with the same names and signatures: `ensureDemoSeed` (nothing), `listDemoTitles`/`listDemoPeople`/
  `listDemoCredits`/`listDemoPersonProfiles`/`listDemoTrailers` (`[]`), `getDemoTitle`/`getDemoPerson` (`undefined`),
  `getDemoPersonProfile`/`getDemoTrailer` (`null`), `upsertDemoTitle` (`false`), the other upserts (nothing).

**`qapp.ts`** (new): `objectToBase64 = async (o) => toBase64(JSON.stringify(o))` over Q-Tube's `core.ts`.

### Q-Tube's own (not from Subscreen; no header line, skip when syncing)

**`utils/screenExtras.ts`**: the rating index (`loadRatingIndex`, spec B.6), `seriesForEpisode` and the rating
publish with its local copy. They sit inside the port so the facade can load them lazily (only thin wrappers stay
in the main chunk). Built only from the port's exports, so a sync needs no change here unless those exports change.

### Not ported

React, MUI and jotai code (the UI is Q-Tube's own); `comments.ts` (Q-Tube uses spec B.11 in `threads.ts`);
`bookmarkSync.ts`, `avatar.ts`, `qTubeSubtitleResources.ts`, `hubErrors.ts` (Q-Tube has `errorText`/`isHubDecline`);
`publishDraft.ts` (its draft store is rebuilt over idb by the Movie/Series forms).

## Known differences and inherited costs

**Blocked raters: the rating index and `loadRatingSummary` can disagree.** Both read rating rows through the port's
`searchResources`, which asks the node with `excludeblocked=true` first and repeats the search without it only when
that answer is empty. The index's prefix search of every rating row is never empty, so it always leaves out raters the
node blocks. The search for one title (`loadRatingSummary`, Subscreen's code) is empty when every rater of that title is
blocked, so it repeats without `excludeblocked` and counts them. Result: such a title is unrated in browse (filters and
sort use the index through `ratingsByWatchKey`) but shows a score on its title page. Subscreen's title page shows the
same score, so the per-title path stays verbatim. Seen on the local node 2026-12-09: 1 title of 56 rated
(`subscreen_rating_0035f6e43b6d3206`, one rater, blocked). Screen mode must not expect browse and title page to agree
for such titles. A fix belongs in Subscreen first (one rule for both paths, blocked raters left out), then here.

**The grouped series are kept in IndexedDB here.** Subscreen's `storeSeriesGroups` (L2137) writes them to sessionStorage,
where they never fit (about 7.3 M characters), so each page load there scans again for 4-6 s. Q-Tube keeps them in the
`qtube.lists` database instead; the same change belongs in Subscreen.

**Reads go through `lib/nodeFetch.ts`.** Every read from the node in `qdn.ts`, `names.ts`, `tips.ts` and
`publishBatches.ts` calls `nodeFetch` where Subscreen calls `fetch`: without cookies, so on a connection of their own beside the one the videos come over.

## Storage keys

Hub and GO serve every Q-App under one origin, so Q-Tube and Subscreen share `localStorage`, `sessionStorage` and
IndexedDB names. Every key the port can touch:

| key (Subscreen) | file | Q-Tube port | why |
|---|---|---|---|
| `subscreen.series.groups.v28` (sessionStorage) | qdn.ts L2132 | IndexedDB `qtube.lists`, record `series` | too large for sessionStorage (see above) |
| `subscreen.moved.v1` | qdn.ts L948 | `qt.subscreen.moved.v1` | local edits of one app must not move titles in the other |
| `subscreen.demo.ratings` | demoStore.ts L21 | `qt.subscreen.demo.ratings` | pending ratings are reconciled per app; sharing the key is an open question |
| other `subscreen.demo.*`, `seeded.*` | demoStore.ts L20-32 | not used (stubbed) | Q-Tube must never read Subscreen's demo seed |
| `subscreen.watchHistory.v1*` | watchHistory.ts L9 | not used: Q-Tube keeps its own history and adapts it (screen mode's `historyAdapter`) | the port is imported for types and `titleWatchKey` only |
| `subscreen.preferredName.*` | names.ts L158 | not used: Q-Tube's active name | one source of truth per app |

Nothing in the port uses IndexedDB. In-memory caches (searches, bodies, ratings, grouping) are per page.

## Lint

`eslint.config.js` turns off `no-useless-assignment`, `no-useless-escape` and `@typescript-eslint/no-unused-vars` for
`src/qt/lib/subscreen/**` only, so the verbatim code stays verbatim (e.g. `seriesGroup.ts` L406 `\-`). No per-line
`eslint-disable` comments were needed.
