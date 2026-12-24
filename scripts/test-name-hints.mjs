// The names suggested after an "@" (src/qt/lib/nameHints.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  afterPicked,
  nameAtCaret,
  nameToken,
  rankNames,
  withAt,
  withName,
} from '../src/qt/lib/nameHints.ts';

const at = (marked) => {
  const caret = marked.indexOf('|');
  return nameAtCaret(marked.replace('|', ''), caret);
};

test('a name is written after an "@" at the start or after a space', () => {
  assert.deepEqual(at('@|'), { at: 0, end: 1, query: '' });
  assert.deepEqual(at('hi @Mu|'), { at: 3, end: 6, query: 'Mu' });
  assert.deepEqual(at('hi\n@Mu|'), { at: 3, end: 6, query: 'Mu' });
  assert.equal(at('me@Mu|'), null);
  assert.equal(at('hi Mu|'), null);
  assert.equal(at('hi |@Mu'), null);
});

test('names have spaces, one at a time, and no more than a name can', () => {
  assert.equal(at('@Crypto M|')?.query, 'Crypto M');
  assert.equal(at('@Crypto |')?.query, 'Crypto ');
  assert.equal(at('@Crypto  M|'), null);
  assert.equal(at('@Crypto\nM|'), null);
  assert.equal(at(`@${'a'.repeat(40)}|`)?.query.length, 40);
  assert.equal(at(`@${'a'.repeat(41)}|`), null);
  assert.equal(at('@{Crypto M|'), null);
});

test('an "@" put before a word looks that word up, without its mark', () => {
  assert.deepEqual(at('ask @|Mugician!'), {
    at: 4,
    end: 13,
    query: 'Mugician',
  });
  assert.deepEqual(at('ask @Mug|ician now'), {
    at: 4,
    end: 13,
    query: 'Mugician',
  });
  assert.deepEqual(at('ask @Mug |ician'), { at: 4, end: 9, query: 'Mug ' });
});

test('a picked name goes in with a space, in braces when it has any sign', () => {
  assert.equal(nameToken('Q-Tube_1'), '@Q-Tube_1');
  assert.equal(nameToken('Crypto Market'), '@{Crypto Market}');
  assert.equal(nameToken('a.b'), '@{a.b}');
  const text = 'ask @mug please';
  assert.deepEqual(withName(text, nameAtCaret(text, 8), 'Mugician'), {
    text: 'ask @Mugician please',
    caret: 14,
  });
  assert.deepEqual(withName('@cr', nameAtCaret('@cr', 3), 'Crypto Market'), {
    text: '@{Crypto Market} ',
    caret: 17,
  });
});

test('the words after a picked name are not looked up', () => {
  const picked = ['@Mugician'];
  assert.equal(afterPicked('@Mugician hello', 15, picked), true);
  assert.equal(afterPicked('@Mugician', 9, picked), false);
  assert.equal(afterPicked('@Mugician and @Bo', 17, picked), false);
});

test('the very name first, then its beginnings, then those with it inside', () => {
  const names = ['Bobby', 'Bo', 'Ana Bo', 'Bo', 'bora', 'Cyd'];
  assert.deepEqual(rankNames(names, 'bo', []), [
    'Bo',
    'bora',
    'Bobby',
    'Ana Bo',
  ]);
  assert.deepEqual(rankNames(names, 'bo', ['Bobby', 'Ana Bo']), [
    'Bo',
    'Bobby',
    'bora',
    'Ana Bo',
  ]);
  assert.deepEqual(rankNames(['Cyd', 'Ana'], '', ['Cyd', 'Ana']), [
    'Ana',
    'Cyd',
  ]);
  assert.equal(
    rankNames(
      Array.from({ length: 90 }, (_, i) => `n${i}`),
      'n',
      []
    ).length,
    40
  );
});

test('an "@" from the button stands on its own, in place of what is selected', () => {
  assert.deepEqual(withAt('', 0, 0), { text: '@', caret: 1 });
  assert.deepEqual(withAt('hi', 2, 2), { text: 'hi @', caret: 4 });
  assert.deepEqual(withAt('hi you', 3, 6), { text: 'hi @', caret: 4 });
});

test('an app goes in as its address', () => {
  const at = nameAtCaret('see @Q-M', 8);
  assert.deepEqual(withName('see @Q-M', at, 'Q-Mail', 'qortal://APP/Q-Mail'), {
    text: 'see qortal://APP/Q-Mail ',
    caret: 24,
  });
});

test('an "@" with a space after it is only a sign', () => {
  assert.equal(at('Live @ Berlin|'), null);
  assert.equal(at('Live @ |'), null);
});

test('an "@" from the button leaves the word behind it alone', () => {
  const put = withAt('Welcome to my channel', 0, 0);
  assert.deepEqual(put, { text: '@ Welcome to my channel', caret: 1 });
  const name = nameAtCaret(put.text, put.caret);
  assert.deepEqual(name, { at: 0, end: 1, query: '' });
  assert.equal(
    withName(put.text, name, 'Bob').text,
    '@Bob Welcome to my channel'
  );
});
