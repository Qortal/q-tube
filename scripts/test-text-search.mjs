// The text search on Movies and TV Series (textMatcher in src/qt/lib/subscreen/utils/searchRank.ts).
// Run: node --experimental-strip-types --no-warnings --test scripts/test-text-search.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textMatcher } from '../src/qt/lib/subscreen/utils/searchRank.ts';

const finds = (query, text) => textMatcher(query)(text);
const LOTR = 'The Lord of the Rings: The Two Towers (2002) Frodo and Sam go on. MyMovies';

test('each word on its own, in any order', () => {
  for (const q of ['lord of the rings', 'lord rings', 'rings lord', 'LORD  two', 'towers mymovies', 'lor']) assert.ok(finds(q, LOTR), q);
  assert.ok(!finds('lord hobbit', LOTR));
});

test('hyphens, signs, accents and spaces do not matter', () => {
  for (const q of ['spider-man', 'spider man', 'spiderman', 'Spiderman 2002', 'homecoming spiderman']) assert.ok(finds(q, 'Spider-Man: Homecoming 2002'), q);
  assert.ok(finds('spider man', 'Spiderman'));
  assert.ok(finds('xmen', 'X-Men First Class'));
  assert.ok(finds('schindlers list', "Schindler's List"));
  assert.ok(finds('amelie', 'Amélie'));
  assert.ok(finds('wall-e', 'WALL·E'));
});

test('a word is not put together from the ends of others', () => {
  assert.ok(!finds('hero', 'The Road'));
  assert.ok(!finds('hero', 'He robs a bank'));
});

test('nothing typed passes all; signs only are looked for as they are', () => {
  assert.ok(finds('', 'Any'));
  assert.ok(finds('  ', 'Any'));
  assert.ok(finds('???', 'What???'));
  assert.ok(!finds('???', 'What'));
});
