// feeds.mjs: finding a site's feed and reading it
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedsIn, feedTitle, findFeed, isFeed, readFeed, readOpml, siteAddress } from '../feeds.mjs';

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

test('a name is words, not markup: "NYT &gt; Top Stories" reads "NYT > Top Stories", wherever it came from', () => {
  const nyt = '<?xml version="1.0"?><rss version="2.0"><channel><title>NYT &gt; Top Stories</title><item><title>Taiwan&#8217;s chips &amp; spies</title><link>https://www.nytimes.com/a.html</link><description>It&#x2019;s &lt;b&gt;bold&lt;/b&gt;</description></item></channel></rss>';
  const f = readFeed(nyt, 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml');
  assert.equal(f.title, 'NYT > Top Stories'); assert.equal(f.items[0].title, 'Taiwan\u2019s chips & spies'); assert.equal(f.items[0].text, 'It\u2019s bold');
  assert.deepEqual(readOpml('<opml><body><outline title="NYT &gt; Top Stories" xmlUrl="http://www.nytimes.com/services/xml/rss/nyt/HomePage.xml"/></body></opml>'), [{ url: 'https://www.nytimes.com/services/xml/rss/nyt/HomePage.xml', title: 'NYT > Top Stories' }]);
  assert.deepEqual(feedsIn('<link rel="alternate" type="application/rss+xml" title="NYT &gt; World" href="/w.xml">', 'https://a.test/'), [{ url: 'https://a.test/w.xml', title: 'NYT > World' }]);
  assert.equal(feedTitle('NYT &gt; Top Stories'), 'NYT > Top Stories', 'a name kept before'); assert.equal(feedTitle('Tom &amp;amp; Jerry'), 'Tom &amp; Jerry', 'once only'); assert.equal(feedTitle('a &bogus; b'), 'a &bogus; b');
});

test('a podcast feed (Patreon-style: CDATA, an enclosure, an address with a key) keeps its sound and its words', () => {
  const pod = '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title><![CDATA[Some Show & Friends]]></title><item><title><![CDATA[Episode 1: <Pilot>]]></title><enclosure url="https://c10.patreonusercontent.com/a.mp3?token-time=1&amp;token-hash=x" type="audio/mpeg" length="9"/><pubDate>Wed, 24 Dec 2026 10:00:00 GMT</pubDate><guid>p1</guid><description><![CDATA[<p>Hello</p>]]></description></item></channel></rss>';
  const f = readFeed(pod, 'https://www.patreon.com/rss/show?auth=abc');
  assert.equal(f.title, 'Some Show & Friends'); assert.equal(f.items[0].audio, 'https://c10.patreonusercontent.com/a.mp3?token-time=1&token-hash=x'); assert.equal(f.items[0].text, 'Hello');
});
