// Checks src/qt/lib/videoLinks.ts: how a video's link is checked, written into the description and
// read back, including LinQ's descriptions.
// Run: node --experimental-strip-types scripts/test-videolinks.mjs   (Node 22.6 or newer)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { footerLinks, linkLabel, normalizeLink, withFooterLink } from '../src/qt/lib/videoLinks.ts';

const url = (s) => {
  const r = normalizeLink(s);
  assert.ok(r.ok, `${s}: ${r.ok ? '' : r.error}`);
  return r.url;
};
const refused = (s) => assert.equal(normalizeLink(s).ok, false, s);

// A real LinQ listing (drunk2606, "Igorski live").
const LINQ = 'drunk2606\n\n—\nSource: https://rumble.com/v7jqhhg-igorski-live.html\nqortal://app/linqs/igorcoin';

test('qortal links are written the way every host opens them', () => {
  assert.equal(url('qortal://app/linqs/igorsein'), 'qortal://APP/linqs/igorsein');
  assert.equal(url('APP/LinQs'), 'qortal://APP/LinQs');
  assert.equal(url('QORTAL://WEBSITE/A3Podcast/014/index.html'), 'qortal://WEBSITE/A3Podcast/014/index.html');
  assert.equal(url('qortal://APP/Copy/'), 'qortal://APP/Copy');
  assert.equal(url('qortal://APP/Simon%20James'), 'qortal://APP/Simon%20James');
  assert.equal(url('  qortal://APP/Q-Tube/channel/x?t=5  '), 'qortal://APP/Q-Tube/channel/x?t=5');
  assert.equal(url('qortal://use-group/action-join/groupid-42'), 'qortal://use-group/action-join/groupid-42');
  assert.equal(url('qortal://use-app-page/app/Q-Tube'), 'qortal://use-app-page/APP/Q-Tube');
  for (const bad of ['qortal://APP/My App', 'qortal://APP/x/../y', 'qortal://APP/x/%2e%2e/y', 'qortal://use-group/action-join/groupid-0', 'qortal://LinQs', 'qortal://', 'qortal://APP/', 'qortal://VIDEO/x/y', 'qortal://APP/%E0%A4%A', 'qortal://use-other/x', `qortal://APP/${'n'.repeat(41)}`])
    refused(bad);
  assert.match(normalizeLink('qortal://LinQs').error, /APP\//);
});

test('web links', () => {
  assert.equal(url('example.com/a'), 'https://example.com/a');
  assert.equal(url('https://rumble.com/v7jqhhg-igorski-live.html'), 'https://rumble.com/v7jqhhg-igorski-live.html');
  for (const bad of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'ftp://x.com', 'http://user:pw@x.com', 'https://qortal.org@evil.com', 'localhost', 'vbscript:x', 'a\\b', '', '   ', `https://x.com/${'a'.repeat(300)}`])
    refused(bad);
});

test('links in the footer', () => {
  assert.deepEqual(footerLinks(LINQ), [
    { kind: 'web', url: 'https://rumble.com/v7jqhhg-igorski-live.html', label: 'Source' },
    { kind: 'qortal', url: 'qortal://APP/linqs/igorcoin', label: null },
  ]);
  // The plain text of LinQ's HTML has no blank line before the "—".
  assert.deepEqual(footerLinks(LINQ.replace('\n\n—', '\n—')), footerLinks(LINQ));
  // LinQ wrote the app line twice on some videos.
  assert.equal(footerLinks(`${LINQ}\nqortal://app/linqs/igorcoin`).length, 2);
  assert.deepEqual(footerLinks('Show notes at:\nqortal://WEBSITE/A3Podcast/014/index.html'), []);
  assert.deepEqual(footerLinks(''), []);
  // Only the last footer counts, and lines that are not links are passed over.
  assert.deepEqual(footerLinks('—\nLink: qortal://APP/a\n\nmore text\n—\nThanks for watching\nLink: qortal://app/b').map((l) => l.url), ['qortal://APP/b']);
  assert.deepEqual(footerLinks('—\nLink: javascript:alert(1)\nLink: qortal://APP/x/../y'), []);
});

test('the link is written as the last line', () => {
  const L = 'qortal://APP/LinQs';
  assert.equal(withFooterLink('Hello\nworld\n\n', L), 'Hello\nworld\n\n—\nLink: qortal://APP/LinQs');
  assert.equal(withFooterLink('', L), '—\nLink: qortal://APP/LinQs');
  // Into LinQ's footer, after its lines: no second "—".
  const linq = withFooterLink(LINQ, L);
  assert.equal(linq, `${LINQ}\nLink: qortal://APP/LinQs`);
  // LinQ checks only the text before "\n\n—\nSource:", so it sees no change.
  const body = (t) => t.split('\n\n—\nSource:')[0];
  assert.equal(body(linq), body(LINQ));
  // Twice gives the same text; another link is added after it; none takes them away.
  for (const t of ['Hello', '', LINQ, 'a\n—\nThanks']) {
    const once = withFooterLink(t, L);
    assert.equal(withFooterLink(once, L), once);
    assert.equal(withFooterLink(once, 'https://example.com/'), `${once}\nLink: https://example.com/`);
    assert.equal(withFooterLink(once, null), t.replace(/\s+$/, ''));
  }
  // The user's own "Link:" lines stay.
  const own = 'My video\n\n—\nLink: https://patreon.com/me\nLink: https://ko-fi.com/me\nThanks';
  assert.equal(withFooterLink(own, L), `${own}\nLink: qortal://APP/LinQs`);
  assert.equal(withFooterLink('My video\n\n—\nLink: https://patreon.com/me', L), 'My video\n\n—\nLink: https://patreon.com/me\nLink: qortal://APP/LinQs');
  // No link and none written before: the text is not touched at all.
  assert.equal(withFooterLink('Hello  \n', null), 'Hello  \n');
  assert.equal(withFooterLink(LINQ, null), LINQ);
  assert.deepEqual(footerLinks(withFooterLink('Hi', L)), [{ kind: 'qortal', url: L, label: 'Link' }]);
});

test('pasted marks and characters that end a link', () => {
  assert.equal(url('qortal://APP/Q-Tube\u200b'), 'qortal://APP/Q-Tube');
  assert.equal(url('\u200bqortal://APP/Q-\u202eTube'), 'qortal://APP/Q-Tube');
  assert.equal(url('example.com/a\u200b'), 'https://example.com/a');
  assert.equal(url("qortal://WEBSITE/MySite/page(2).html"), 'qortal://WEBSITE/MySite/page%282%29.html');
  assert.equal(url("qortal://APP/Q-Tube/search?q=don't"), 'qortal://APP/Q-Tube/search?q=don%27t');
  assert.equal(url('https://example.com/a(b)'), 'https://example.com/a%28b%29');
  // Written that way, the whole link stays one link in a description, and reads back the same.
  const text = withFooterLink('Hi', url('qortal://WEBSITE/MySite/page(2).html'));
  assert.deepEqual(footerLinks(text).map((l) => l.url), ['qortal://WEBSITE/MySite/page%282%29.html']);
});

test('every footer link is read, in order', () => {
  const t = withFooterLink('Links:\n—\nhttps://a.com\nhttps://b.com\nhttps://c.com\nhttps://d.com', 'qortal://APP/Q-Shop');
  assert.deepEqual(footerLinks(t).map((l) => l.url), ['https://a.com/', 'https://b.com/', 'https://c.com/', 'https://d.com/', 'qortal://APP/Q-Shop']);
});

test('labels', () => {
  const q = (u) => linkLabel({ kind: 'qortal', url: u, label: null });
  assert.equal(q('qortal://APP/linqs/igorcoin'), 'linqs › igorcoin');
  assert.equal(q('qortal://APP/Simon%20James'), 'Simon James');
  assert.equal(q('qortal://use-group/action-join/groupid-42'), 'Join group 42');
  assert.equal(q('qortal://use-app-page/APP/Q-Tube'), 'Q-Tube page');
  assert.equal(linkLabel({ kind: 'web', url: 'https://www.example.com/x', label: null }), 'example.com');
});
