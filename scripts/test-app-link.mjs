// A link to a page of this app pasted into the search field (src/qt/lib/appLink.ts): which links
// open a page, and its address in the app.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-app-link.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appPathOf } from '../src/qt/lib/appLink.ts';

const APPS = ['Q-Tube', 'Copy'];

test('a video link opens its watch page', () => {
  assert.deepEqual(appPathOf('qortal://APP/Q-Tube/video/Alice/qtube_vid_abc_metadata', APPS), {
    page: 'video',
    path: '/video/Alice/qtube_vid_abc_metadata',
    name: 'Alice',
    id: 'qtube_vid_abc_metadata',
  });
  // A link to one of its comments.
  assert.equal(appPathOf('qortal://APP/Q-Tube/video/Alice/qtube_vid_abc_metadata/c1', APPS)?.path, '/video/Alice/qtube_vid_abc_metadata/c1');
});

test('channel, playlist and title links', () => {
  assert.deepEqual(appPathOf('qortal://APP/Q-Tube/channel/Bob', APPS), { page: 'channel', path: '/channel/Bob', name: 'Bob', id: '' });
  assert.equal(appPathOf('qortal://APP/Q-Tube/channel/Bob/playlists', APPS)?.path, '/channel/Bob/playlists');
  assert.deepEqual(appPathOf('qortal://APP/Q-Tube/playlist/Bob/qtube_playlist_x', APPS), { page: 'playlist', path: '/playlist/Bob/qtube_playlist_x', name: 'Bob', id: 'qtube_playlist_x' });
  assert.deepEqual(appPathOf('qortal://APP/Q-Tube/title/DOCUMENT/Carol/movie_1_metadata?episode=2', APPS), {
    page: 'title',
    path: '/title/DOCUMENT/Carol/movie_1_metadata?episode=2',
    name: 'Carol',
    id: 'movie_1_metadata',
  });
});

test('a copy under a name of its own, in any capitals', () => {
  assert.equal(appPathOf('qortal://APP/Copy/video/Alice/v_metadata', APPS)?.path, '/video/Alice/v_metadata');
  assert.equal(appPathOf('qortal://app/q-tube/VIDEO/Alice/v_metadata', APPS)?.path, '/video/Alice/v_metadata');
  assert.equal(appPathOf('QORTAL://APP/copy/channel/Bob', APPS)?.page, 'channel');
  // Without that name, its links are another app's.
  assert.equal(appPathOf('qortal://APP/Copy/video/Alice/v_metadata', ['Q-Tube', null]), null);
});

test('the moment (t=) is kept, also typed after an &', () => {
  assert.equal(appPathOf('qortal://APP/Q-Tube/video/Alice/v_metadata?t=90', APPS)?.path, '/video/Alice/v_metadata?t=90');
  assert.equal(appPathOf('qortal://APP/Q-Tube/video/Alice/v_metadata&t=1m30s', APPS)?.path, '/video/Alice/v_metadata?t=1m30s');
  assert.equal(appPathOf('qortal://APP/Q-Tube/video/Alice/v_metadata?t=5&t=9', APPS)?.path, '/video/Alice/v_metadata?t=5&t=9');
  assert.equal(appPathOf('qortal://APP/Q-Tube/video/Alice/v_metadata#x', APPS)?.path, '/video/Alice/v_metadata');
});

test('encoded names stay encoded in the address and are read for the row', () => {
  const l = appPathOf('qortal://APP/Q-Tube/video/HESUS%20STREAM%2B/v_metadata', APPS);
  assert.equal(l?.path, '/video/HESUS%20STREAM%2B/v_metadata');
  assert.equal(l?.name, 'HESUS STREAM+');
  assert.equal(appPathOf('qortal://APP/Q-Tube/channel/%D0%A5%D0%95%D0%A1%D0%A3%D0%A1', APPS)?.name, 'ХЕСУС');
  // Spaces around the pasted link.
  assert.equal(appPathOf('  qortal://APP/Q-Tube/channel/Bob \n', APPS)?.path, '/channel/Bob');
});

test('anything else is searched for as words', () => {
  for (const text of [
    'qortal',
    'qortal://',
    'qortal://APP/Q-Tube',
    'qortal://APP/Q-Tube/',
    'qortal://APP/Q-Tube/video/Alice',
    'qortal://APP/Q-Tube/playlist/Bob',
    'qortal://APP/Q-Tube/title/DOCUMENT/Carol',
    'qortal://APP/Q-Tube/notifications',
    'qortal://APP/Q-Tube/settings',
    'qortal://APP/Q-Tube/constructor/x/y',
    'qortal://APP/Torq/rev/Alice/rev_1',
    'qortal://APP/Q-Tube-Old/video/Alice/v_metadata',
    'qortal://WEBSITE/Q-Tube/video/Alice/v_metadata',
    'https://example.com/video/Alice/v_metadata',
    'watch qortal://APP/Q-Tube/video/Alice/v_metadata',
    'qortal://APP/Q-Tube/video/%E0%A4%A/v_metadata',
    'qortal://APP/Q-Tube/channel/%20',
  ])
    assert.equal(appPathOf(text, APPS), null, text);
});

test('a link with parts no page of the app takes is searched for as words, so it opens nothing', () => {
  for (const text of [
    // Steps up the path: the browser would open another page (here Settings).
    'qortal://APP/Q-Tube/video/../../settings',
    'qortal://APP/Q-Tube/video/Alice/..',
    'qortal://APP/Q-Tube/video/./v_metadata',
    'qortal://APP/Q-Tube/video/%2E%2E/%2e%2e/settings',
    'qortal://APP/Q-Tube/channel/Bob/.%2E',
    'qortal://APP/Q-Tube/video/x/..\\..\\settings',
    'qortal://APP/Q-Tube/video/Alice%2Fx/v_metadata',
    // Parts beyond the page's.
    'qortal://APP/Q-Tube/video/a/b/c/d',
    'qortal://APP/Q-Tube/channel/Bob/playlists/x',
    'qortal://APP/Q-Tube/title/DOCUMENT/Carol/movie_1_metadata/x',
    // A title of a service the app opens no page for.
    'qortal://APP/Q-Tube/title/WEBSITE/a/b',
  ])
    assert.equal(appPathOf(text, APPS), null, text);
  // Its own parts still open it: a playlist's entry, a title in any capitals.
  assert.equal(appPathOf('qortal://APP/Q-Tube/playlist/Bob/p_1/DOCUMENT/Alice/v_metadata', APPS)?.path, '/playlist/Bob/p_1/DOCUMENT/Alice/v_metadata');
  assert.equal(appPathOf('qortal://APP/Q-Tube/title/playlist/Carol/series_1', APPS)?.id, 'series_1');
});
