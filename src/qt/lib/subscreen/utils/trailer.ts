// Ported from Subscreen src/utils/trailer.ts @ ee4455e; keep in step with it.
import { SUBSCREEN_TRAILER_BASE, SUBSCREEN_TRAILER_VIDEO_BASE } from '../constants/qdn';
import type { TitleRef } from '../types/title';
import { titleHash } from './hash';

export function trailerDocumentId(ref: TitleRef) {
  return `${SUBSCREEN_TRAILER_BASE}${titleHash(ref.service, ref.name, ref.identifier)}`;
}

export function trailerVideoId(ref: TitleRef) {
  return `${SUBSCREEN_TRAILER_VIDEO_BASE}${titleHash(ref.service, ref.name, ref.identifier)}`;
}

export function sameTitleRef(a?: TitleRef | null, b?: TitleRef | null) {
  return Boolean(
    a &&
      b &&
      a.service === b.service &&
      a.name === b.name &&
      a.identifier === b.identifier
  );
}
