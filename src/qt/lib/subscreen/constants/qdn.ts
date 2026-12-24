// Ported from Subscreen src/constants/qdn.ts @ ee4455e; keep in step with it.
export const useTestIdentifiers = false;

const qtubeBase = useTestIdentifiers ? 'MYTEST_' : 'qtube_';
const subscreenBase = useTestIdentifiers ? 'MYTEST_ss_' : 'subscreen_';

export const QTUBE_VIDEO_BASE = `${qtubeBase}vid_`;
export const QTUBE_PLAYLIST_BASE = `${qtubeBase}playlist_`;
export const QTUBE_COMMENT_BASE = `qc_v1_${qtubeBase}`;

export const SUBSCREEN_RATING_BASE = `${subscreenBase}rating_`;
export const SUBSCREEN_CREDITS_BASE = `${subscreenBase}credits_`;
export const SUBSCREEN_PERSON_BASE = `${subscreenBase}person_`;
export const SUBSCREEN_PERSON_PROFILE_BASE = `${subscreenBase}person_profile_`;
export const SUBSCREEN_TRAILER_BASE = `${subscreenBase}trailer_`;
export const SUBSCREEN_TRAILER_VIDEO_BASE = `${subscreenBase}trailervid_`;
export const SUBSCREEN_TIP_BASE = `${subscreenBase}tip_`;
export const SUBSCREEN_SERIES_BASE = `${subscreenBase}series_`;
export const SUBSCREEN_BOOKMARKS_ID = `${subscreenBase}bookmarks`;
export const GROUPED_SERIES_NAME = 'subscreen';

export const CATEGORY_MOVIES = 1;
export const CATEGORY_SERIES = 2;

export const APP_NAME = 'Subscreen';
