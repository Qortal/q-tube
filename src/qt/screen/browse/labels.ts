// Words for the browse filters, shared by the toolbar and the filter sheet.
import type { CatalogKind, LengthFilter, ProgressFilter } from '../../lib/subscreen/utils/catalogBrowse';

export interface GenreChoice {
  id: number;
  name: string;
  count: number;
  exact: boolean;
}

/** "Comedy (12)", or "(~12)" for a movie count that is still an estimate (short videos not read yet). */
export const genreLabel = (g: GenreChoice, kind: CatalogKind) => (g.count ? `${g.name} (${kind === 'movies' && !g.exact ? '~' : ''}${g.count})` : g.name);

/** As many "+ Comedy" as follow the chosen genres; the filters list the others too. */
export const ALONG_MAX = 6;

export function lengthText(kind: CatalogKind, v: LengthFilter): string {
  if (v === 'any') return kind === 'movies' ? 'Any length' : 'Any count';
  if (kind === 'movies') return v === 'short' ? 'Under 90 min' : v === 'medium' ? '90–150 min' : 'Over 150 min';
  return v === 'short' ? '1–6 episodes' : v === 'medium' ? '7–16 episodes' : '17+ episodes';
}

export function progressText(v: ProgressFilter): string {
  return v === 'continue' ? 'Continue watching' : v === 'unseen' ? 'Not started' : v === 'watched' ? 'Finished' : 'Any progress';
}

