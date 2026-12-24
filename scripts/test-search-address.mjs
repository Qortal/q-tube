// The address of a typed search (src/qt/lib/searchAddress.ts): what the results page keeps.
// Run: node --experimental-strip-types --no-warnings --test scripts/test-search-address.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchAddress } from '../src/qt/lib/searchAddress.ts';

const at = (words, on, deep) => {
  const [path, query] = searchAddress(words, on === null ? null : new URLSearchParams(on), deep).split('?');
  assert.equal(path, '/search');
  return Object.fromEntries(new URLSearchParams(query));
};

test('from another page: the words alone', () => {
  assert.deepEqual(at('monero & co', null), { q: 'monero & co' });
  assert.deepEqual(at('monero', null, true), { q: 'monero', mode: 'deep' });
});

test('on the results page the category and the tab stay', () => {
  assert.deepEqual(at('monero', 'q=bitcoin&cat=902-903'), { q: 'monero', cat: '902-903' });
  assert.deepEqual(at('monero', 'q=bitcoin&tab=channels'), { q: 'monero', tab: 'channels' });
});

test('Deep stays on with all its filters', () => {
  assert.deepEqual(at('monero', 'q=bitcoin&mode=deep&type=movie&genre=101&yf=2000&yt=2010&len=long&ch=Ann'), { q: 'monero', mode: 'deep', type: 'movie', genre: '101', yf: '2000', yt: '2010', len: 'long', ch: 'Ann' });
});

test('to Deep from the results page: the category goes along, the tab does not', () => {
  assert.deepEqual(at('monero', 'q=bitcoin&cat=902&tab=channels', true), { q: 'monero', mode: 'deep', cat: '902' });
});

test('nothing else in the address goes along', () => {
  assert.deepEqual(at('monero', 'q=bitcoin&theme=dark'), { q: 'monero' });
});
