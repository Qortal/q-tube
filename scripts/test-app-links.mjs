// Q-Apps and websites named in a text (src/qt/lib/appLinks.ts), and the links in it (format.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appAddress,
  appOfAddress,
  appsIn,
  encoded,
  plainMentions,
  rankApps,
  withApps,
} from '../src/qt/lib/appLinks.ts';
import { linkify } from '../src/qt/lib/format.ts';

test('an app, a website and a widget are written as their addresses, and read back', () => {
  const all = [
    [{ kind: 'APP', name: 'Q-Mail' }, 'qortal://APP/Q-Mail'],
    [
      { kind: 'WEBSITE', name: 'Simon James' },
      'qortal://WEBSITE/Simon%20James',
    ],
    [{ kind: 'APP', name: "It's (me)." }, 'qortal://APP/It%27s%20%28me%29%2E'],
    [
      { kind: 'WIDGET', name: 'Q-Mail', identifier: 'mail-1' },
      'qortal://APP/Q-Mail?identifier=mail-1',
    ],
  ];
  for (const [app, url] of all) {
    assert.equal(appAddress(app), url);
    assert.deepEqual(appOfAddress(url), app);
  }
  assert.deepEqual(appOfAddress('QORTAL://app/Q-Mail/'), {
    kind: 'APP',
    name: 'Q-Mail',
  });
});

test('an address of something in an app is not the app', () => {
  for (const url of [
    'qortal://APP/Q-Tube/video/Bob/x',
    'qortal://APP/Q-Tube?t=5',
    'qortal://WEBSITE/A/page.html',
    'qortal://WEBSITE/A?identifier=x',
    'qortal://use-group/action-join/groupid-4',
    'https://example.com',
    'qortal://APP/',
  ])
    assert.equal(appOfAddress(url), null, url);
});

const row = (name, more) => ({ name, metadata: { title: name }, ...more });

test('the node’s answer: apps, and only those of its other resources that are widgets', () => {
  assert.deepEqual(
    appsIn(
      [
        row('Q-Mail', { identifier: 'default' }),
        row('Q-Mail', {
          identifier: 'w',
          metadata: { title: 'Inbox', tags: ['Go-Widget'] },
        }),
        row('Q-Mail', { identifier: 'other' }),
        { name: 'NoTitle' },
        { metadata: {} },
        null,
      ],
      'APP'
    ).map((a) => [a.kind, a.name, a.title]),
    [
      ['APP', 'Q-Mail', 'Q-Mail'],
      ['WIDGET', 'Q-Mail', 'Inbox'],
      ['APP', 'NoTitle', 'NoTitle'],
    ]
  );
  assert.deepEqual(appsIn({ error: 1 }, 'APP'), []);
});

test('best first, each once; names carry their apps, titles found alone come last', () => {
  const app = (name, kind = 'APP', title = name) => ({ name, kind, title });
  const ranked = rankApps(
    [
      app('My Q-Mail Site', 'WEBSITE'),
      app('Q-Mail'),
      app('Q-Mail'),
      app('Post', 'APP', 'q-mail for shops'),
      app('Other'),
    ],
    'q-mail'
  );
  assert.deepEqual(
    ranked.map((a) => a.name),
    ['Q-Mail', 'Post', 'My Q-Mail Site']
  );
  const rows = withApps(
    ['q-mail', 'Bob'],
    [app('Q-Mail', 'WEBSITE'), app('Q-Mail'), app('Post')]
  );
  assert.deepEqual(
    rows.map((r) => [r.name, r.apps.map((a) => a.kind)]),
    [
      ['q-mail', ['APP', 'WEBSITE']],
      ['Bob', []],
      ['Post', ['APP']],
    ]
  );
});

test('on one line: names without braces, apps by name', () => {
  assert.equal(
    plainMentions(
      'hi @{Simon James}, see qortal://APP/Q-Mail. And qortal://APP/Q-Tube/video/a/b'
    ),
    'hi @Simon James, see Q-Mail. And qortal://APP/Q-Tube/video/a/b'
  );
});

const links = (text) => linkify(text).flatMap((p) => (p.href ? [p.href] : []));
const whole = (text) =>
  assert.equal(
    linkify(text)
      .map((p) => p.text)
      .join(''),
    text
  );

test('what a sentence puts after a link is not part of it', () => {
  for (const [text, found] of [
    ['See https://example.com/a. Then', ['https://example.com/a']],
    ['(qortal://APP/Q-Mail), ok', ['qortal://APP/Q-Mail']],
    [
      'https://en.wikipedia.org/wiki/Ship_(boat) and',
      ['https://en.wikipedia.org/wiki/Ship_(boat)'],
    ],
    [
      '(https://en.wikipedia.org/wiki/Ship_(boat))',
      ['https://en.wikipedia.org/wiki/Ship_(boat)'],
    ],
    ['www.example.com/x!', ['https://www.example.com/x']],
    ['a@www.example.com www.nope', []],
    ['https:// and qortal://', []],
    ['Qortal://APP/x?t=1', ['Qortal://APP/x?t=1']],
  ]) {
    assert.deepEqual(links(text), found, text);
    whole(text);
  }
});

test('a name with a web address in it is a name, and a channel link ends where its name does', () => {
  assert.deepEqual(links('hi @{www.archaix.com} yo'), []);
  whole('hi @{www.archaix.com} yo');
  const link = `qortal://APP/Q-Tube/channel/${encoded('HELLO!')}`;
  assert.deepEqual(links(`See ${link}.`), [link]);
  assert.equal(decodeURIComponent(link).split('/').pop(), 'HELLO!');
});
