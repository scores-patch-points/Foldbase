// feeds.mjs: finding a site's feed and reading it
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedsIn, findFeed, isFeed, readFeed, readOpml, siteAddress } from '../feeds.mjs';

const RSS = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>A &amp; B</title>
<item><title>Older</title><link>https://a.test/1</link><guid>1</guid><pubDate>Mon, 01 Dec 2025 10:00:00 GMT</pubDate><description>short</description></item>
<item><title>Newer</title><link>/2</link><guid>2</guid><pubDate>Tue, 02 Dec 2025 10:00:00 GMT</pubDate><description>short</description><content:encoded><![CDATA[<p>One</p><p>Two<script>bad()</script></p>]]></content:encoded><enclosure url="https://a.test/2.mp3" type="audio/mpeg" length="1"/></item>
</channel></rss>`;

test('a typed address becomes https, and what is not an address is refused', () => {
  assert.equal(siteAddress('a.test'), 'https://a.test/'); assert.equal(siteAddress('http://a.test/x'), 'https://a.test/x'); assert.equal(siteAddress('feed://a.test/rss'), 'https://a.test/rss');
  for (const bad of ['', 'hello', 'javascript:alert(1)', 'two words']) assert.equal(siteAddress(bad), '', bad);
});

test('a feed is read newest first, with its whole text as plain words, its sound, and full links', () => {
  const f = readFeed(RSS, 'https://a.test/feed'); assert.equal(f.title, 'A & B'); assert.deepEqual(f.items.map((i) => i.title), ['Newer', 'Older']);
  const [n] = f.items; assert.equal(n.link, 'https://a.test/2'); assert.equal(n.audio, 'https://a.test/2.mp3'); assert.equal(n.date, '2025-12-02T10:00:00.000Z');
  assert.match(n.text, /One\s+Two/); assert.doesNotMatch(n.text, /<|bad\(/);
});

test('a site is followed by the feed its page names; a feed address is used as it is; a page with none finds nothing', async () => {
  const page = '<html><head><link rel="alternate" type="application/rss+xml" title="Posts" href="/feed.xml"><link rel="stylesheet" href="x.css"></head></html>';
  assert.deepEqual(feedsIn(page, 'https://a.test/'), [{ url: 'https://a.test/feed.xml', title: 'Posts' }]);
  const asked = [], get = async (u) => { asked.push(u); return { 'https://a.test/': page, 'https://a.test/feed.xml': RSS, 'https://b.test/': '<html></html>' }[u]; };
  assert.equal((await findFeed('a.test', get)).url, 'https://a.test/feed.xml'); assert.deepEqual(asked, ['https://a.test/', 'https://a.test/feed.xml']);
  assert.equal((await findFeed('https://a.test/feed.xml', get)).items.length, 2); assert.equal(await findFeed('b.test', get), null);
  assert.equal(isFeed(page), false); assert.equal(isFeed(RSS), true);
});

test('a list from another reader (OPML) gives its feeds and skips its folders', () => {
  assert.deepEqual(readOpml('<opml><body><outline text="News"><outline text="A" xmlUrl="https://a.test/feed?x=1&amp;y=2"/><outline title="B" text="b" xmlUrl="http://b.test/rss"/></outline></body></opml>'),
    [{ url: 'https://a.test/feed?x=1&y=2', title: 'A' }, { url: 'https://b.test/rss', title: 'B' }]);
});
