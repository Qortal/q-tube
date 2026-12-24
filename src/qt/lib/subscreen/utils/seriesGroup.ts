// Ported from Subscreen src/utils/seriesGroup.ts @ ee4455e; keep in step with it.
import { CATEGORY_SERIES, GROUPED_SERIES_NAME, SUBSCREEN_SERIES_BASE } from '../constants/qdn';
import type { CatalogItem, SeriesVersion, TitleRef, VideoRef } from '../types/title';
import { bestQuality, isShortVideo, parseQualityFromText, stripQualityTokens } from './media';
import { pickVerticalPoster } from './posterPick';

export type EpisodeKind = 'episode' | 'chapter' | 'part';

/** Q-Tube cuts a video's title to this length in its metadata. */
const QTUBE_TITLE_MAX = 50;

export interface ParsedShow {
  seriesTitle: string;
  seriesKey: string;
  season?: number;
  episode?: number;
  episodeTitle?: string;
  quality?: number;
  episodeKind?: EpisodeKind;
}

interface Marker {
  index: number;
  length: number;
  season?: number;
  episode?: number;
  kind?: EpisodeKind;
}

export function isGroupedSeriesRef(ref: TitleRef) {
  return ref.identifier.startsWith(SUBSCREEN_SERIES_BASE);
}

export function groupedSeriesRef(seriesKey: string): TitleRef {
  return {
    name: GROUPED_SERIES_NAME,
    service: 'PLAYLIST',
    identifier: `${SUBSCREEN_SERIES_BASE}${seriesKey.replace(/\s+/g, '_').slice(0, 72)}`,
  };
}

export function parseShowTitle(title?: string, identifier?: string): ParsedShow {
  const fromTitle = parseOne(title || '');
  const fromId = parseOne(identifierToTitle(identifier || ''));
  const seriesTitle = usableSeriesTitle(fromTitle.seriesTitle)
    ? fromTitle.seriesTitle
    : fromId.seriesTitle;
  if (!isUsableSeriesKey(seriesKey(seriesTitle))) {
    return {
      seriesTitle: '',
      seriesKey: '',
      season: fromTitle.season ?? fromId.season,
      episode: fromTitle.episode ?? fromId.episode,
      episodeTitle: fromTitle.episodeTitle || fromId.episodeTitle,
      quality: fromTitle.quality ?? fromId.quality,
      episodeKind: fromTitle.episodeKind || fromId.episodeKind,
    };
  }
  const merged: ParsedShow = {
    seriesTitle,
    seriesKey: seriesKey(seriesTitle),
    season: fromTitle.season ?? fromId.season,
    episode: fromTitle.episode ?? fromId.episode,
    episodeTitle: fromTitle.episodeTitle || fromId.episodeTitle,
    quality: fromTitle.quality ?? fromId.quality,
    episodeKind: fromTitle.episodeKind || fromId.episodeKind,
  };
  if (merged.episode != null || merged.season != null) return merged;
  const trailing = trailingSeriesPart(title, identifier);
  if (!trailing) return merged;
  return {
    ...merged,
    seriesTitle: trailing.seriesTitle,
    seriesKey: trailing.seriesKey,
    episode: trailing.episode,
    episodeKind: trailing.kind,
  };
}

/**
 * Parses a video's title, or a series' own name. A number ending a series' name belongs to
 * the name: "Babylon 5" isn't episode 5 of "Babylon", and "Galactica 1980" isn't "Galactica"
 * from 1980 (a publisher writes that as "Galactica (1980)").
 */
function parseSeriesItem(item: Pick<CatalogItem, 'kind' | 'title' | 'ref'>): ParsedShow {
  if (item.kind === 'playlist') {
    const named = parseOne(item.title);
    if (isUsableSeriesKey(named.seriesKey)) {
      if (named.episode != null || named.season != null) return named;
      const whole = item.title.replace(/\s+/g, ' ').trim();
      return /\s(?:19|20)\d{2}$/.test(item.title.trim())
        ? { ...named, seriesTitle: whole, seriesKey: seriesKey(whole) }
        : named;
    }
  }
  return parseShowTitle(item.title, item.ref.identifier);
}

/** The id a published TV series has once it is put together with others of its name, or null. */
export function groupedIdOf(item: Pick<CatalogItem, 'kind' | 'title' | 'ref' | 'category'>) {
  if (item.category !== CATEGORY_SERIES) return null;
  if (isGroupedSeriesRef(item.ref)) return item.ref.identifier;
  const key = parseSeriesItem(item).seriesKey;
  return isUsableSeriesKey(key) ? groupedSeriesRef(key).identifier : null;
}

/**
 * Whether a video in the Movies category is really one part of a series. The title
 * decides: identifiers are cut off mid-word. A bare number ("Iron Man 2") is a sequel,
 * and the end of a title Q-Tube cut off means nothing.
 */
export function looksLikeNumberedEpisode(title?: string, identifier?: string) {
  const known = title?.trim();
  if (!known) return parseOne(identifierToTitle(identifier || '')).episode != null;
  if (parseOne(known).episode != null) return true;
  if (known.length >= QTUBE_TITLE_MAX) return false;
  if (/\s\d{1,2}$/.test(known) && !/[:.–—-]\s*\d{1,2}$/.test(known)) return false;
  return Boolean(trailingSeriesPart(known));
}

export function isOrphanEpisode(item: Pick<CatalogItem, 'title' | 'ref'>) {
  const parsed = parseShowTitle(item.title, item.ref.identifier);
  return parsed.episode != null && !isUsableSeriesKey(parsed.seriesKey);
}

export function isLooseSeriesVideo(item: Pick<CatalogItem, 'title' | 'ref' | 'kind'>) {
  if (item.kind === 'playlist') return false;
  if (isOrphanEpisode(item)) return true;
  const parsed = parseShowTitle(item.title, item.ref.identifier);
  return parsed.episode == null && parsed.season == null;
}

export function episodeIdentity(ref: {
  service?: string;
  name: string;
  identifier: string;
}) {
  const identifier = (ref.identifier || '').replace(/_metadata$/i, '').toLowerCase();
  const name = (ref.name || '').trim().toLowerCase();
  const service = (ref.service || 'DOCUMENT').toUpperCase();
  const family = service === 'VIDEO' || service === 'DOCUMENT' ? 'MEDIA' : service;
  return `${family}:${name}:${identifier}`;
}

export function groupedEpisodeIdentities(groups: CatalogItem[]) {
  const keys = new Set<string>();
  for (const group of groups) {
    for (const episode of group.episodes || []) {
      keys.add(episodeIdentity(episode));
    }
    for (const version of group.versions || []) {
      for (const episode of version.item?.episodes || []) {
        keys.add(episodeIdentity(episode));
      }
    }
  }
  return keys;
}

function identifierToTitle(identifier: string) {
  return identifier
    .replace(/_metadata$/i, '')
    .replace(/^qtube_(?:vid|playlist)_/i, '')
    .replace(/_[a-zA-Z0-9]{4,10}$/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
}

function parseOne(raw: string): ParsedShow {
  let text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return { seriesTitle: '', seriesKey: '' };

  const quality = parseQualityFromText(text);
  if (quality) text = stripQualityTokens(text);
  text = text.replace(/[()[\]]/g, ' ').replace(/\s+/g, ' ').trim();

  const markers = collectMarkers(text);
  let season: number | undefined;
  let episode: number | undefined;
  let episodeKind: EpisodeKind | undefined;
  let episodeTitle: string | undefined;
  let seriesTitle = text;

  if (markers.length > 0) {
    const first = markers[0];
    for (const marker of markers) {
      if (marker.season != null) season = marker.season;
      if (marker.episode != null) {
        episode = marker.episode;
        episodeKind = marker.kind || episodeKind;
      }
    }
    seriesTitle = text.slice(0, first.index);
    let after = text.slice(first.index + first.length);
    after = after.replace(
      /^(?:[-–—|=:,.\s]+|(?:chapters?|chaps?|episodes?|eps?|parts?|pts?|season|series)\.?\s*\d{1,3}(?:\s*of\s*\d{1,3})?\s*)+/i,
      ''
    );
    episodeTitle = cleanEpisodeName(after);
    if (episodeTitle && isRedundantEpisodeName(episodeTitle, episode, episodeKind)) {
      episodeTitle = undefined;
    }
  } else {
    const dashParts = text.split(/\s+[-–—|:]\s+/);
    if (dashParts.length >= 2) {
      seriesTitle = dashParts[0];
      episodeTitle = cleanEpisodeName(dashParts.slice(1).join(' — '));
    }
  }

  seriesTitle = cleanSeriesTitle(seriesTitle);
  const yearOnly = /^(.*?)[.\s]((?:19|20)\d{2})$/.exec(seriesTitle);
  if (yearOnly && usableSeriesTitle(yearOnly[1])) {
    seriesTitle = cleanSeriesTitle(yearOnly[1]);
  }
  if (!usableSeriesTitle(seriesTitle) && episodeTitle && season == null && episode == null) {
    seriesTitle = cleanSeriesTitle(firstTitleSegment(episodeTitle));
    if (seriesTitle) episodeTitle = undefined;
  }

  if (isEpisodeCode(seriesTitle)) {
    seriesTitle = '';
  }

  return {
    seriesTitle,
    seriesKey: seriesKey(seriesTitle),
    season,
    episode,
    episodeTitle,
    quality,
    episodeKind,
  };
}

function collectMarkers(text: string): Marker[] {
  const markers: Marker[] = [];

  const se = text.match(/\bS(\d{1,2})\s*E(\d{1,3})\b/i);
  if (se && se.index != null) {
    markers.push({
      index: se.index,
      length: se[0].length,
      season: Number(se[1]),
      episode: Number(se[2]),
      kind: 'episode',
    });
  }

  const nxn = text.match(/\b(\d{1,2})x(\d{1,3})\b/i);
  if (nxn && nxn.index != null) {
    markers.push({
      index: nxn.index,
      length: nxn[0].length,
      season: Number(nxn[1]),
      episode: Number(nxn[2]),
      kind: 'episode',
    });
  }

  const seasonMatch =
    text.match(/\b(?:seasons?|series)\s*[,._-]*\s*(\d{1,2})\b/i) ||
    text.match(/\bseason(\d{1,2})\b/i);
  if (seasonMatch && seasonMatch.index != null) {
    markers.push({
      index: seasonMatch.index,
      length: seasonMatch[0].length,
      season: Number(seasonMatch[1]),
    });
  }

  const numbered =
    /\b(?:chapters?|chaps?|ch(?=\s*\.?\s*\d)|episodes?|eps?|ep(?=\s*\.?\s*\d)|parts?|pts?|pt|teil|odcinek|cz[eę][sś][cć])\.?\s*(\d{1,3})(?:\s*of\s*\d{1,3})?\b/i.exec(
      text
    );
  if (numbered && numbered.index != null) {
    const token = numbered[0].toLowerCase();
    const kind: EpisodeKind = token.startsWith('ch')
      ? 'chapter'
      : token.startsWith('pt') || token.startsWith('part')
        ? 'part'
        : 'episode';
    markers.push({
      index: numbered.index,
      length: numbered[0].length,
      episode: Number(numbered[1]),
      kind,
    });
  }

  const wordChapter =
    /\b(?:chapters?|chaps?|episodes?|eps?|parts?|pts?)\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i.exec(
      text
    );
  if (wordChapter && wordChapter.index != null) {
    const token = wordChapter[0].toLowerCase();
    const kind: EpisodeKind = token.startsWith('ch')
      ? 'chapter'
      : token.startsWith('pt') || token.startsWith('part')
        ? 'part'
        : 'episode';
    markers.push({
      index: wordChapter.index,
      length: wordChapter[0].length,
      episode: wordNumber(wordChapter[1]),
      kind,
    });
  }

  const dashedNumber = /\s+[-–—]\s+(\d{1,3})\s+[-–—]\s+/.exec(text);
  if (dashedNumber && dashedNumber.index != null) {
    markers.push({
      index: dashedNumber.index,
      length: dashedNumber[0].length,
      episode: Number(dashedNumber[1]),
      kind: 'episode',
    });
  }

  const yearPart = /[.\s]((?:19|20)\d{2})[-_.](\d{1,2})\s*$/.exec(text);
  if (yearPart && yearPart.index != null) {
    markers.push({
      index: yearPart.index,
      length: yearPart[0].length,
      episode: Number(yearPart[2]),
      kind: 'part',
    });
  }

  const seasonEpisode = /\s+(\d{1,2})[-.](\d{1,3})$/.exec(text);
  if (seasonEpisode && seasonEpisode.index != null && !yearPart) {
    markers.push({
      index: seasonEpisode.index,
      length: seasonEpisode[0].length,
      season: Number(seasonEpisode[1]),
      episode: Number(seasonEpisode[2]),
      kind: 'episode',
    });
  }

  return markers.sort((a, b) => a.index - b.index);
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

function wordNumber(value: string) {
  return WORD_NUMBERS[value.toLowerCase()] || 0;
}

export function posterFingerprint(poster?: string) {
  if (!poster) return '';
  if (poster.startsWith('data:')) {
    if (poster.length < 4000) return '';
    return `d:${poster.length}:${poster.slice(22, 60)}:${poster.slice(-24)}`;
  }
  const clean = poster.split('?')[0];
  if (clean.startsWith('http') || clean.startsWith('/') || clean.startsWith('qortal')) {
    return clean;
  }
  return '';
}

function trailingSeriesPart(title?: string, identifier?: string) {
  const texts = [title || '', identifierToTitle(identifier || '')].filter(Boolean);
  for (const text of texts) {
    const numbered = /^(.*?)(?:[:.\s]|[-–—])+0*(\d{1,2})$/.exec(text.trim());
    if (numbered) {
      const base = cleanSeriesTitle(numbered[1]);
      const episode = Number(numbered[2]);
      if (isUsableSeriesKey(seriesKey(base)) && episode >= 1 && episode <= 40) {
        return { seriesTitle: base, seriesKey: seriesKey(base), episode, kind: 'part' as EpisodeKind };
      }
    }
    // Only the title's own "a"/"b" of a split file: a capital is a cut-off word or "Plan B".
    const letter = text === title ? /^(.*?)(?:[:.\s]|[-–—])+([a-d])$/.exec(text.trim()) : null;
    if (letter && text.length < QTUBE_TITLE_MAX) {
      const base = cleanSeriesTitle(letter[1]);
      if (isUsableSeriesKey(seriesKey(base))) {
        return {
          seriesTitle: base,
          seriesKey: seriesKey(base),
          episode: letter[2].toLowerCase().charCodeAt(0) - 96,
          kind: 'part' as EpisodeKind,
        };
      }
    }
  }
  return null;
}

function isRedundantEpisodeName(name: string, episode?: number, kind?: EpisodeKind) {
  if (episode == null) return false;
  const token = kind === 'chapter' ? 'chapters?' : kind === 'part' ? 'parts?' : 'episodes?';
  return new RegExp(`^${token}\\s*0*${episode}$`, 'i').test(name.trim());
}

function firstTitleSegment(value: string) {
  return value.split(/\s+[-–—|:]\s+/)[0] || value;
}

function stripEdgeSeparators(value: string) {
  return value.replace(/^[\s.:_|–—\-]+/u, '').replace(/[\s.:_|–—\-]+$/u, '').trim();
}

function cleanSeriesTitle(value: string) {
  const next = stripEdgeSeparators(
    value
      .replace(/\bgrand finale\b/gi, ' ')
      .replace(/\bfinale\b/gi, ' ')
      .replace(/\bcomplete series\b/gi, ' ')
      .replace(/\s+(?:-|–|—|:)\s+(?:by|with)\s+.+$/i, ' ')
      .replace(/\s+(?:seasons?|series)\s*[,._-]*\s*\d{1,2}\s*$/i, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
  return stripEdgeSeparators(next.replace(/\b(?:19|20)\d{2}\b$/g, '').trim());
}

function usableSeriesTitle(value: string) {
  return isUsableSeriesKey(seriesKey(value));
}

function cleanEpisodeName(value: string) {
  const cleaned = value
    .replace(/^[-–—|:=,.\s]+/, '')
    .replace(/[-–—|:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || undefined;
}

export function seriesKey(name: string) {
  return name
    .toLowerCase()
    .replace(/f\*+k/g, 'fuck')
    .replace(/s\*+t/g, 'shit')
    .replace(/\*/g, '')
    .replace(/&/g, ' and ')
    .replace(/\b(grand finale|finale)\b/g, ' ')
    .replace(/[:'",.!?]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, '')
    .trim();
}

function isEpisodeCode(value: string) {
  return /^s\d{1,2}e\d{1,3}$/i.test(value.replace(/\s+/g, ''));
}

function isUsableSeriesKey(key: string) {
  return Boolean(key) && key.length >= 2 && !isEpisodeCode(key);
}

export function formatEpisodeCode(
  season?: number,
  episode?: number,
  kind?: EpisodeKind
) {
  if (season != null && episode != null) {
    return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
  }
  if (episode == null) return '';
  if (kind === 'chapter') return `Chapter ${episode}`;
  if (kind === 'part') return `Part ${episode}`;
  return `E${String(episode).padStart(2, '0')}`;
}

export function countSeriesSeasons(
  episodes?: Array<{
    season?: number;
    episodeTitle?: string;
    identifier?: string;
    label?: string;
  }>
) {
  if (!episodes?.length) return 0;
  const seasons = new Set<number>();
  for (const episode of episodes) {
    const parsed = parseShowTitle(
      episode.episodeTitle || episode.label,
      episode.identifier
    );
    const season = episode.season ?? parsed.season;
    if (season != null) seasons.add(season);
  }
  if (seasons.size > 0) return seasons.size;
  return 1;
}

export function formatSeriesCatalogMeta(
  episodes?: Array<{
    season?: number;
    episodeTitle?: string;
    identifier?: string;
    label?: string;
  }>
) {
  const episodeCount = episodes?.length || 0;
  if (!episodeCount) return '';
  const episodeText = `${episodeCount} ${episodeCount === 1 ? 'episode' : 'episodes'}`;
  const seasons = countSeriesSeasons(episodes);
  if (seasons > 1) return `${seasons} seasons · ${episodeText}`;
  return episodeText;
}

export function episodeLabel(ref: VideoRef, fallbackTitle?: string) {
  if (ref.label) return ref.label;
  const code = formatEpisodeCode(ref.season, ref.episode, ref.episodeKind);
  const name =
    fallbackTitle && fallbackTitle !== 'Untitled' ? fallbackTitle : ref.episodeTitle;
  if (code && name) return `${code} — ${name}`;
  if (code) return code;
  return name || '';
}

export function groupSeriesItems(items: CatalogItem[]): CatalogItem[] {
  const buckets = new Map<
    string,
    {
      titles: string[];
      episodes: Map<string, VideoRef>;
      poster?: string;
      posterRef?: TitleRef;
      description?: string;
      htmlDescription?: string;
      created?: number;
      subcategory?: number;
      genres?: number[];
      year?: number;
      commentsId?: string;
      commentsName?: string;
      commentsFromPlaylist?: boolean;
      fromPlaylist?: boolean;
      publishers: Set<string>;
      duration?: number;
      fileSize?: number;
      quality?: number;
    }
  >();
  const usedIdentities = new Set<string>();

  const addPublisher = (
    bucket: { publishers: Set<string> },
    name?: string
  ) => {
    if (name && name !== GROUPED_SERIES_NAME) bucket.publishers.add(name);
  };

  const addEpisode = (
    key: string,
    ref: VideoRef,
    parsed: ParsedShow,
    created?: number,
    order = 0
  ) => {
    const bucket = buckets.get(key);
    if (!bucket) return;
    if (isShortVideo(ref.duration)) return;
    const enriched: VideoRef = {
      ...ref,
      service: ref.service || 'DOCUMENT',
      season: parsed.season ?? ref.season,
      episode: parsed.episode ?? ref.episode,
      episodeTitle: parsed.episodeTitle || ref.episodeTitle,
      episodeKind: parsed.episodeKind || ref.episodeKind,
      quality: parsed.quality ?? ref.quality,
      order: ref.order ?? order,
      label:
        ref.label ||
        episodeLabel({
          ...ref,
          season: parsed.season ?? ref.season,
          episode: parsed.episode ?? ref.episode,
          episodeTitle: parsed.episodeTitle || ref.episodeTitle,
          episodeKind: parsed.episodeKind || ref.episodeKind,
        }),
    };
    const identity = episodeIdentity(enriched);
    // Per publisher, so another publisher's numbering never overwrites an episode:
    // splitSeriesVersions decides whether they are versions or one show in pieces.
    const slot =
      enriched.episode != null
        ? `${enriched.name.trim().toLowerCase()}:se:${enriched.season ?? 0}:${enriched.episode}`
        : `id:${identity}`;
    const existing = bucket.episodes.get(slot);
    if (!existing || (enriched.quality || 0) > (existing.quality || 0)) {
      bucket.episodes.set(slot, enriched);
    }
    if (created && (!bucket.created || created > bucket.created)) {
      bucket.created = created;
    }
    usedIdentities.add(episodeIdentity(enriched));
  };

  const resolveParsed = (item: CatalogItem): ParsedShow => parseSeriesItem(item);

  const addItemToBucket = (item: CatalogItem, parsed: ParsedShow, forceEpisode?: number) => {
    if (!isUsableSeriesKey(parsed.seriesKey) || isShortVideo(item.duration)) return false;
    let bucket = buckets.get(parsed.seriesKey);
    if (!bucket) {
      bucket = { titles: [], episodes: new Map(), publishers: new Set() };
      buckets.set(parsed.seriesKey, bucket);
    }
    bucket.titles.push(parsed.seriesTitle);
    if (item.description && (!bucket.description || item.description.length > bucket.description.length)) {
      bucket.description = item.description;
      bucket.htmlDescription = item.htmlDescription;
    }
    if (item.poster) {
      const chosen = pickVerticalPoster([
        { poster: bucket.poster, posterRef: bucket.posterRef },
        { poster: item.poster, posterRef: item.posterRef || item.ref },
      ]);
      bucket.poster = chosen.poster;
      bucket.posterRef = chosen.posterRef;
    }
    if (!bucket.posterRef) bucket.posterRef = item.ref;
    if (item.subcategory != null) {
      bucket.subcategory = item.subcategory;
      bucket.genres = item.genres;
    }
    if (item.year && !bucket.year) bucket.year = item.year;
    if (item.created && (!bucket.created || item.created > bucket.created)) {
      bucket.created = item.created;
    }
    if (item.duration && item.duration > 0 && !bucket.duration) {
      bucket.duration = item.duration;
    }
    if (item.fileSize && item.fileSize > 0 && !bucket.fileSize) {
      bucket.fileSize = item.fileSize;
    }
    const itemQuality = bestQuality(item.quality, parsed.quality);
    if (itemQuality && (!bucket.quality || itemQuality > bucket.quality)) {
      bucket.quality = itemQuality;
    }
    addPublisher(bucket, item.ref.name);
    addPublisher(bucket, item.commentsName);
    if (
      item.commentsId &&
      (!bucket.commentsId || (item.kind === 'playlist' && !bucket.commentsFromPlaylist))
    ) {
      bucket.commentsId = item.commentsId;
      bucket.commentsName = item.commentsName || item.ref.name;
      bucket.commentsFromPlaylist = item.kind === 'playlist';
    }

    if (item.kind === 'playlist' && item.episodes?.length) {
      bucket.fromPlaylist = true;
      // Identifiers are cut off and "Pt One" is a story's part, not the show's episode one:
      // only a real episode number counts, otherwise the playlist's order decides.
      const used = new Set<string>();
      item.episodes.forEach((episode, index) => {
        const named = parseShowTitle(episode.episodeTitle, episode.identifier);
        const season = named.season ?? parsed.season;
        let number =
          (named.episodeKind === 'part' ? undefined : named.episode) ?? episode.episode ?? index + 1;
        while (used.has(`${season ?? 0}:${number}`)) number += 1;
        used.add(`${season ?? 0}:${number}`);
        addPublisher(bucket, episode.name);
        addEpisode(
          parsed.seriesKey,
          episode,
          {
            ...named,
            seriesTitle: parsed.seriesTitle,
            seriesKey: parsed.seriesKey,
            season,
            episode: number,
            episodeKind: named.episodeKind === 'part' ? undefined : named.episodeKind || parsed.episodeKind,
          },
          item.created,
          index
        );
      });
      return true;
    }

    if (item.kind === 'video') {
      addEpisode(
        parsed.seriesKey,
        {
          name: item.ref.name,
          identifier: item.ref.identifier,
          service: item.ref.service,
          duration: item.duration,
          quality: item.quality ?? parsed.quality,
        },
        {
          ...parsed,
          episode: parsed.episode ?? forceEpisode,
        },
        item.created
      );
      return true;
    }
    return false;
  };

  // A video in a playlist belongs to that show. Its own title says nothing about the show:
  // Alley Cats' episode "Lost" isn't part of Lost, nor "War Of The Gods Pt One" a show.
  const inPlaylist = new Set(
    items
      .filter((item) => item.kind === 'playlist')
      .flatMap((item) => (item.episodes || []).map((episode) => episodeIdentity(episode)))
  );

  for (const item of items) {
    if (item.kind === 'video' && inPlaylist.has(episodeIdentity(item.ref))) continue;
    const parsed = resolveParsed(item);
    if (!isUsableSeriesKey(parsed.seriesKey)) continue;
    if (item.category !== CATEGORY_SERIES && item.kind === 'video' && parsed.episode == null) {
      continue;
    }
    addItemToBucket(item, parsed);
  }

  for (const item of items) {
    if (item.kind !== 'video' || isShortVideo(item.duration)) continue;
    const identity = episodeIdentity(item.ref);
    if (usedIdentities.has(identity) || inPlaylist.has(identity)) continue;
    const parsed = resolveParsed(item);
    if (!isUsableSeriesKey(parsed.seriesKey) || !buckets.has(parsed.seriesKey)) continue;
    addItemToBucket(item, parsed, parsed.episode ?? 1);
  }

  mergePosterClusters(items, buckets, addItemToBucket, resolveParsed);

  return [...buckets.entries()]
    .map(([key, bucket]) => {
      const episodes = [...bucket.episodes.values()].sort(compareEpisodes);
      return {
        key,
        item: {
          ref: groupedSeriesRef(key),
          kind: 'playlist' as const,
          title: pickDisplayTitle(bucket.titles),
          description: bucket.description || '',
          htmlDescription: bucket.htmlDescription,
          poster: bucket.poster,
          posterRef: bucket.posterRef,
          category: CATEGORY_SERIES,
          subcategory: bucket.subcategory,
          genres: bucket.genres,
          year: bucket.year,
          created: bucket.created,
          duration: bucket.duration,
          fileSize: bucket.fileSize,
          quality:
            bucket.quality ||
            bestQuality(...episodes.map((episode) => episode.quality)),
          episodes,
          commentsId: bucket.commentsId,
          commentsName: bucket.commentsName,
          publishers: [...bucket.publishers],
        } satisfies CatalogItem,
      };
    })
    .filter(({ item }) => {
      if (!item.episodes?.length) return false;
      return item.episodes.length >= 2;
    })
    .map(({ item }) => item)
    .sort((a, b) => (b.created || 0) - (a.created || 0));
}

function pickDisplayTitle(titles: string[]) {
  const counts = new Map<string, number>();
  for (const title of titles) {
    const cleaned = title.trim();
    if (!cleaned) continue;
    counts.set(cleaned, (counts.get(cleaned) || 0) + 1);
  }
  return (
    [...counts.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0])
    )[0]?.[0] || 'Untitled'
  );
}

function compareEpisodes(a: VideoRef, b: VideoRef) {
  const seasonA = a.season ?? 999;
  const seasonB = b.season ?? 999;
  if (seasonA !== seasonB) return seasonA - seasonB;
  const episodeA = a.episode ?? 999;
  const episodeB = b.episode ?? 999;
  if (episodeA !== episodeB) return episodeA - episodeB;
  return (a.order ?? 0) - (b.order ?? 0);
}

type SeriesBucket = {
  titles: string[];
  episodes: Map<string, VideoRef>;
  poster?: string;
  posterRef?: TitleRef;
  description?: string;
  htmlDescription?: string;
  created?: number;
  subcategory?: number;
  genres?: number[];
  commentsId?: string;
  commentsName?: string;
  commentsFromPlaylist?: boolean;
  fromPlaylist?: boolean;
  publishers: Set<string>;
  duration?: number;
  fileSize?: number;
  quality?: number;
};

function mergePosterClusters(
  items: CatalogItem[],
  buckets: Map<string, SeriesBucket>,
  addItemToBucket: (item: CatalogItem, parsed: ParsedShow, forceEpisode?: number) => boolean,
  resolveParsed: (item: CatalogItem) => ParsedShow
) {
  const owner = new Map<string, string>();
  const absorb = (targetKey: string, sourceKey: string) => {
    if (targetKey === sourceKey) return;
    const target = buckets.get(targetKey);
    const source = buckets.get(sourceKey);
    if (!target || !source) return;
    for (const title of source.titles) target.titles.push(title);
    for (const [slot, episode] of source.episodes) {
      if (!target.episodes.has(slot)) target.episodes.set(slot, episode);
    }
    const chosenPoster = pickVerticalPoster([
      { poster: target.poster, posterRef: target.posterRef },
      { poster: source.poster, posterRef: source.posterRef },
    ]);
    target.poster = chosenPoster.poster;
    target.posterRef = chosenPoster.posterRef;
    if (source.description && (!target.description || source.description.length > target.description.length)) {
      target.description = source.description;
      target.htmlDescription = source.htmlDescription;
    }
    if (source.created && (!target.created || source.created > target.created)) {
      target.created = source.created;
    }
    if (source.duration && !target.duration) target.duration = source.duration;
    if (source.fileSize && !target.fileSize) target.fileSize = source.fileSize;
    const mergedQuality = bestQuality(target.quality, source.quality);
    if (mergedQuality) target.quality = mergedQuality;
    if (source.fromPlaylist) target.fromPlaylist = true;
    for (const name of source.publishers) target.publishers.add(name);
    buckets.delete(sourceKey);
    for (const [cluster, key] of owner) {
      if (key === sourceKey) owner.set(cluster, targetKey);
    }
  };

  for (const [key, bucket] of buckets) {
    const fingerprint = posterFingerprint(bucket.poster);
    if (!fingerprint) continue;
    for (const publisher of bucket.publishers) {
      const cluster = `${publisher}::${fingerprint}`;
      const existing = owner.get(cluster);
      if (!existing) owner.set(cluster, key);
      else if (existing !== key) {
        const keep = buckets.get(existing)?.fromPlaylist ? existing : key;
        const drop = keep === existing ? key : existing;
        absorb(keep, drop);
      }
    }
  }

  for (const item of items) {
    const fingerprint = posterFingerprint(item.poster);
    if (!fingerprint) continue;
    const cluster = `${item.ref.name}::${fingerprint}`;
    const key = owner.get(cluster);
    if (!key) continue;
    const parsed = resolveParsed(item);
    addItemToBucket(
      item,
      {
        ...parsed,
        seriesKey: key,
        seriesTitle: parsed.seriesTitle || buckets.get(key)?.titles[0] || item.title,
      },
      parsed.episode
    );
  }
}

function mergeEpisodeRef(existing: VideoRef | undefined, next: VideoRef) {
  if (!existing) return next;
  const quality = bestQuality(existing.quality, next.quality);
  return {
    ...existing,
    ...next,
    season: next.season ?? existing.season,
    episode: next.episode ?? existing.episode,
    episodeTitle: next.episodeTitle || existing.episodeTitle,
    episodeKind: next.episodeKind || existing.episodeKind,
    label: next.label || existing.label,
    duration: next.duration || existing.duration,
    quality,
    order: existing.order ?? next.order,
  };
}

export function mergeEpisodeLists(...lists: Array<VideoRef[] | undefined>) {
  return mergeEpisodes(lists, false);
}

function mergeEpisodes(lists: Array<VideoRef[] | undefined>, perPublisher: boolean) {
  const slots = new Map<string, VideoRef>();
  const identityToSlot = new Map<string, string>();
  for (const list of lists) {
    for (const [index, ref] of (list || []).entries()) {
      const parsed = parseShowTitle(
        ref.episodeTitle || ref.label || ref.identifier,
        ref.identifier
      );
      const season = ref.season ?? parsed.season;
      const episode = ref.episode ?? parsed.episode;
      const enriched: VideoRef = {
        ...ref,
        season,
        episode,
        episodeTitle: ref.episodeTitle || parsed.episodeTitle,
        episodeKind: ref.episodeKind || parsed.episodeKind,
        order: ref.order ?? index,
        label:
          ref.label ||
          episodeLabel({
            ...ref,
            season,
            episode,
            episodeTitle: ref.episodeTitle || parsed.episodeTitle,
            episodeKind: ref.episodeKind || parsed.episodeKind,
          }),
      };
      const identity = episodeIdentity(enriched);
      const owner = perPublisher ? `${enriched.name.trim().toLowerCase()}:` : '';
      const numberedSlot =
        enriched.episode != null ? `${owner}se:${enriched.season ?? 0}:${enriched.episode}` : '';
      const slot = identityToSlot.get(identity) || numberedSlot || `id:${identity}`;
      slots.set(slot, mergeEpisodeRef(slots.get(slot), enriched));
      identityToSlot.set(identity, slot);
    }
  }
  return [...slots.values()].sort(compareEpisodes);
}

function sourceKey(ref: TitleRef) {
  return `${ref.service}:${ref.name}:${ref.identifier}`;
}

function playlistSource(ref?: TitleRef) {
  if (!ref || isGroupedSeriesRef(ref) || ref.service !== 'PLAYLIST') return undefined;
  return ref;
}

function itemAsEpisode(item: CatalogItem): VideoRef {
  const parsed = parseShowTitle(item.title, item.ref.identifier);
  const ref: VideoRef = {
    name: item.ref.name,
    identifier: item.ref.identifier,
    service: item.ref.service,
    season: parsed.season,
    episode: parsed.episode,
    episodeTitle: parsed.episodeTitle,
    episodeKind: parsed.episodeKind,
    duration: item.duration,
    quality: item.quality,
  };
  return { ...ref, label: episodeLabel(ref, parsed.episodeTitle || item.title) };
}

export function groupOrphanEpisodes(items: CatalogItem[]): CatalogItem[] {
  const buckets = new Map<string, CatalogItem[]>();
  const leftover: CatalogItem[] = [];
  for (const item of items) {
    if (!isOrphanEpisode(item)) {
      leftover.push(item);
      continue;
    }
    const fingerprint = posterFingerprint(item.poster);
    if (!fingerprint) {
      leftover.push(item);
      continue;
    }
    const key = `${item.ref.name.toLowerCase()}::${fingerprint}`;
    const bucket = buckets.get(key) || [];
    bucket.push(item);
    buckets.set(key, bucket);
  }

  const grouped: CatalogItem[] = [];
  for (const [key, bucket] of buckets) {
    if (bucket.length < 2) {
      leftover.push(...bucket);
      continue;
    }
    grouped.push(
      combineSeriesItems(
        `poster.${seriesKey(key).slice(0, 48)}`,
        bucket.map((item) => ({
          ...item,
          episodes: item.episodes?.length ? item.episodes : [itemAsEpisode(item)],
        }))
      )
    );
  }
  return [...grouped, ...leftover];
}

export function collectSeriesSources(items: CatalogItem[]) {
  const seen = new Set<string>();
  const sources: TitleRef[] = [];
  const add = (ref?: TitleRef) => {
    const playlist = playlistSource(ref);
    if (!playlist) return;
    const key = sourceKey(playlist);
    if (seen.has(key)) return;
    seen.add(key);
    sources.push(playlist);
  };
  for (const item of items) {
    for (const ref of item.sources || []) add(ref);
    add(item.ref);
    add(item.posterRef);
  }
  return sources;
}

function combineSeriesItems(key: string, items: CatalogItem[]): CatalogItem {
  const titles = items.map((item) => parseSeriesItem(item).seriesTitle || item.title);
  const grouped = items.find((item) => isGroupedSeriesRef(item.ref));
  const newest = [...items].sort((left, right) => (right.created || 0) - (left.created || 0))[0];
  const withPoster = pickVerticalPoster(
    items.map((item) => ({
      poster: item.poster,
      posterRef: item.posterRef || item.ref,
    }))
  );
  const publishers = [
    ...new Set(items.flatMap((item) => item.publishers || [item.ref.name])),
  ].filter((name) => name && name !== GROUPED_SERIES_NAME);
  const sources = collectSeriesSources(items);
  const episodes = mergeEpisodes(items.map((item) => item.episodes), true);
  const filed = items.find((item) => item.subcategory != null);
  return {
    ...(grouped || newest),
    ref: grouped?.ref || groupedSeriesRef(key),
    kind: 'playlist',
    title: pickDisplayTitle(titles),
    description:
      [...items].sort((left, right) => right.description.length - left.description.length)[0]
        ?.description || '',
    htmlDescription: items.find((item) => item.htmlDescription)?.htmlDescription,
    poster: withPoster.poster || newest.poster,
    posterRef: withPoster.posterRef || newest.posterRef,
    category: CATEGORY_SERIES,
    subcategory: filed?.subcategory,
    genres: filed?.genres,
    year: items.find((item) => item.year)?.year,
    created: newest.created,
    duration: items.find((item) => item.duration && item.duration > 0)?.duration,
    fileSize: items.find((item) => item.fileSize && item.fileSize > 0)?.fileSize,
    quality: bestQuality(...items.map((item) => item.quality)),
    episodes,
    sources,
    commentsId: items.find((item) => item.commentsId)?.commentsId,
    commentsName: items.find((item) => item.commentsName)?.commentsName,
    publishers,
  };
}

export function absorbSubsetSeries(items: CatalogItem[]) {
  const withEpisodes = items.filter((item) => (item.episodes?.length || 0) > 0);
  const leftover = items.filter((item) => !item.episodes?.length);
  const drop = new Set<string>();
  for (const small of withEpisodes) {
    const smallKey = sourceKey(small.ref);
    if (drop.has(smallKey)) continue;
    const smallIds = new Set((small.episodes || []).map((episode) => episodeIdentity(episode)));
    if (smallIds.size === 0) continue;
    for (const large of withEpisodes) {
      const largeKey = sourceKey(large.ref);
      if (smallKey === largeKey || drop.has(largeKey)) continue;
      if ((large.episodes?.length || 0) <= (small.episodes?.length || 0)) continue;
      const largeIds = new Set((large.episodes || []).map((episode) => episodeIdentity(episode)));
      const overlap = [...smallIds].filter((id) => largeIds.has(id)).length;
      if (overlap === smallIds.size || overlap >= 2) {
        drop.add(smallKey);
        break;
      }
    }
  }
  const kept = withEpisodes.filter((item) => !drop.has(sourceKey(item.ref)));
  const hidden = groupedEpisodeIdentities(kept.filter((item) => (item.episodes?.length || 0) >= 2));
  const leftoverKept = leftover.filter((item) => !hidden.has(episodeIdentity(item.ref)));
  return [...kept, ...leftoverKept];
}

const DESCRIPTION_CLUSTER_LEN = 36;

function descriptionFingerprint(text?: string) {
  return (text || '')
    .replace(/^\*\*category:[^*]+\*\*/i, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function descriptionClusterKey(text?: string) {
  return descriptionFingerprint(text).slice(0, DESCRIPTION_CLUSTER_LEN);
}

function sameSeriesPublisher(left?: string, right?: string) {
  return Boolean(left && right && left.trim().toLowerCase() === right.trim().toLowerCase());
}

export function seedPlaylistEpisodes(
  videoItems: CatalogItem[],
  playlistItems: CatalogItem[]
) {
  const fingerprintCounts = new Map<string, number>();
  for (const playlist of playlistItems) {
    const fingerprint = descriptionClusterKey(playlist.description);
    if (fingerprint.length < DESCRIPTION_CLUSTER_LEN) continue;
    const key = `${playlist.ref.name.trim().toLowerCase()}::${fingerprint}`;
    fingerprintCounts.set(key, (fingerprintCounts.get(key) || 0) + 1);
  }

  return playlistItems.map((playlist) => {
    if (playlist.episodes?.length) return playlist;
    const fingerprint = descriptionClusterKey(playlist.description);
    if (fingerprint.length < DESCRIPTION_CLUSTER_LEN) return playlist;
    const key = `${playlist.ref.name.trim().toLowerCase()}::${fingerprint}`;
    if ((fingerprintCounts.get(key) || 0) > 1) return playlist;
    const members = videoItems.filter(
      (item) =>
        isLooseSeriesVideo(item) &&
        sameSeriesPublisher(item.ref.name, playlist.ref.name) &&
        descriptionClusterKey(item.description) === fingerprint
    );
    if (members.length < 2) return playlist;
    return {
      ...playlist,
      episodes: members.map((item, index) => ({
        ...itemAsEpisode(item),
        order: index,
      })),
    };
  });
}

export function mergeSameSeries(items: CatalogItem[]) {
  const buckets = new Map<string, CatalogItem[]>();
  const leftover: CatalogItem[] = [];
  for (const item of items) {
    const parsed = parseSeriesItem(item);
    if (!isUsableSeriesKey(parsed.seriesKey)) {
      leftover.push(item);
      continue;
    }
    const bucket = buckets.get(parsed.seriesKey) || [];
    bucket.push(item);
    buckets.set(parsed.seriesKey, bucket);
  }

  const merged: CatalogItem[] = [];
  for (const [key, bucket] of buckets) {
    if (bucket.length === 1) {
      const item = bucket[0];
      const parsed = parseSeriesItem(item);
      const title = parsed.seriesTitle || item.title;
      const sources = collectSeriesSources(bucket);
      merged.push(
        title === item.title && sources.length <= 1
          ? item
          : {
              ...item,
              title,
              sources: sources.length ? sources : item.sources,
            }
      );
      continue;
    }
    merged.push(combineSeriesItems(key, bucket));
  }

  const seen = new Set<string>();
  return [...merged, ...leftover]
    .filter((item) => {
      const key = sourceKey(item.ref);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => (right.created || 0) - (left.created || 0));
}

export function findGroupedSeries(
  groups: CatalogItem[],
  ref: TitleRef
): CatalogItem | undefined {
  const all = groups.flatMap((group) => [
    group,
    ...(group.versions || []).flatMap((version) => (version.item ? [version.item] : [])),
  ]);
  if (isGroupedSeriesRef(ref)) {
    return all.find(
      (item) => item.ref.identifier === ref.identifier && item.ref.name === ref.name
    );
  }
  const identity = episodeIdentity(ref);
  return all.find((item) =>
    item.episodes?.some((episode) => episodeIdentity(episode) === identity)
  );
}

/** Episode numbers two publishers must share for their shows to count as versions. */
const VERSION_MIN_OVERLAP = 2;

/**
 * One title with several publishers' episodes. Where their numbering overlaps they each
 * published the show (or different shows of that name), and each stays whole as a version:
 * merged, one would overwrite the other's episodes. Otherwise they are pieces of one show.
 * The publisher with the most episodes is the entry in lists.
 */
export function splitSeriesVersions(item: CatalogItem, playlists: CatalogItem[]): CatalogItem {
  const byPublisher = new Map<string, VideoRef[]>();
  for (const episode of item.episodes || []) {
    const key = episode.name.trim().toLowerCase();
    byPublisher.set(key, [...(byPublisher.get(key) || []), episode]);
  }
  if (byPublisher.size < 2) return item;

  const numbers = (episodes: VideoRef[]) =>
    new Set(
      episodes
        .filter((episode) => episode.episode != null)
        .map((episode) => `${episode.season ?? 0}:${episode.episode}`)
    );
  const [main, ...others] = [...byPublisher.values()].sort((a, b) => b.length - a.length);
  const mainNumbers = numbers(main);
  const isRival = (episodes: VideoRef[]) =>
    [...numbers(episodes)].filter((number) => mainNumbers.has(number)).length >=
    VERSION_MIN_OVERLAP;
  const rivals = others.filter(isRival);
  if (rivals.length === 0) {
    return { ...item, episodes: mergeEpisodeLists(item.episodes) };
  }

  const ownPlaylist = (publisher: string) =>
    playlists.find(
      (playlist) =>
        sameSeriesPublisher(playlist.ref.name, publisher) &&
        parseSeriesItem(playlist).seriesKey === parseSeriesItem(item).seriesKey
    );
  const asVersion = (episodes: VideoRef[], ref: TitleRef, publishers: string[]): CatalogItem => {
    const own = ownPlaylist(episodes[0].name);
    return {
      ...item,
      ref,
      episodes,
      publishers,
      // The other publisher's figures don't describe these files.
      duration: episodes[0].duration,
      fileSize: undefined,
      quality: bestQuality(...episodes.map((episode) => episode.quality)),
      sources: (item.sources || []).filter((source) =>
        publishers.some((name) => sameSeriesPublisher(source.name, name))
      ),
      ...(own
        ? {
            poster: own.poster || item.poster,
            posterRef: own.posterRef || own.ref,
            description: own.description || item.description,
            htmlDescription: own.htmlDescription,
            commentsId: own.commentsId,
            commentsName: own.commentsName,
            subcategory: own.subcategory ?? item.subcategory,
            genres: own.subcategory != null ? own.genres : item.genres,
            year: own.year ?? item.year,
          }
        : {}),
    };
  };

  const pieces = others.filter((episodes) => !isRival(episodes));
  const mainPublishers = [main, ...pieces].map((episodes) => episodes[0].name);
  const lead = asVersion(mergeEpisodeLists(main, ...pieces), item.ref, mainPublishers);
  const rest = rivals.map((episodes) => {
    const slug = episodes[0].name.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const ref = { ...item.ref, identifier: `${item.ref.identifier}~${slug}` };
    return asVersion(mergeEpisodeLists(episodes), ref, [episodes[0].name]);
  });
  const summary = [lead, ...rest].map(
    (version): SeriesVersion => ({
      ref: version.ref,
      publisher: version.publishers?.[0] || version.ref.name,
      episodeCount: version.episodes?.length || 0,
      quality: version.quality,
    })
  );
  return {
    ...lead,
    versions: summary.map((version, index) =>
      index === 0
        ? version
        : { ...version, item: { ...rest[index - 1], versions: summary } }
    ),
  };
}
