// feeds.mjs: finding a site's feed and reading it
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedImage, feedsIn, feedTitle, findFeed, isFeed, podcastShows, readFeed, readOpml, showEpisode, siteAddress } from '../feeds.mjs';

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

test('a podcast gives its cover, else its channel image or logo, and never an episode picture', () => {
  assert.equal(feedImage('<rss><channel><itunes:image href="http://a.test/c.jpg?x=1&amp;y=2"/><image><url>/i.png</url></image><item><itunes:image href="https://a.test/e.jpg"/></item></channel></rss>', 'https://a.test/f'), 'https://a.test/c.jpg?x=1&y=2');
  assert.equal(feedImage('<rss><channel><image><title>t</title><url><![CDATA[/i.png]]></url></image><item/></channel></rss>', 'https://a.test/f'), 'https://a.test/i.png');
  assert.equal(feedImage('<feed><logo>https://a.test/l.png</logo><entry/></feed>', 'https://a.test/f'), 'https://a.test/l.png');
  assert.equal(feedImage('<rss><channel><item><itunes:image href="https://a.test/e.jpg"/><image><url>/x.png</url></image></item></channel></rss>', 'https://a.test/f'), '');
  assert.equal(feedImage('<rss><channel><itunes:image href="javascript:alert(1)"/></channel></rss>', 'https://a.test/f'), '');
  assert.equal(readFeed('<rss><channel><title>P</title><itunes:image href="https://a.test/c.jpg"/></channel></rss>', 'https://a.test/f').image, 'https://a.test/c.jpg');
});

const ep = (id, date, audio = true) => ({ id, title: 'E' + id, date, audio: audio ? 'https://a.test/' + id + '.mp3' : '' });
const FEEDS = [{ id: 'old', title: 'zebra talk' }, { id: 'new', title: 'Apple hour' }, { id: 'words', title: 'Only words' }, { id: 'down', title: 'Broken show' }, { id: 'mid', title: 'mango' }];
const GOT = new Map([
  ['old', { image: 'https://a.test/o.jpg', items: [ep('1', '2025-01-01T00:00:00.000Z'), ep('2', '2025-03-01T00:00:00.000Z'), ep('t', '2026-01-01T00:00:00.000Z', false)] }],
  ['new', { items: [ep('3', '2026-02-01T00:00:00.000Z'), ep('4', '')] }],
  ['words', { items: [ep('5', '2026-12-01T00:00:00.000Z', false)] }],
  ['down', { items: [], err: 'It answered 404.' }],
  ['mid', { items: [ep('6', '2025-06-01T00:00:00.000Z')], err: 'It answered 500.' }],
]);

test('podcasts are a level of shows, one for each feed with episodes, newest episode first; a feed of words only is not one', () => {
  const shows = podcastShows(FEEDS, GOT, new Set(['old|2']));
  assert.deepEqual(shows.map((s) => s.id), ['new', 'mid', 'old', 'down']);
  const old = shows.find((s) => s.id === 'old');
  assert.equal(old.last, '2025-03-01T00:00:00.000Z', 'the last new episode, not the last post of words');
  assert.deepEqual(old.episodes.map((i) => i.id), ['2', '1']); assert.equal(old.fresh, 1); assert.equal(old.image, 'https://a.test/o.jpg');
  assert.deepEqual(old.episodes.map((i) => i.key), ['old|2', 'old|1']); assert.ok(old.episodes.every((i) => i.feed === 'zebra talk' && i.podcast));
  assert.deepEqual(shows.find((s) => s.id === 'new').episodes.map((i) => i.id), ['3', '4'], 'an episode with no date comes last');
});

test('a show that could not be read keeps its place with the reason; one that never was read is last', () => {
  const shows = podcastShows(FEEDS, GOT, new Set());
  const down = shows.at(-1); assert.equal(down.id, 'down'); assert.equal(down.err, 'It answered 404.'); assert.deepEqual(down.episodes, []); assert.equal(down.last, '');
  assert.equal(shows.find((s) => s.id === 'mid').err, 'It answered 500.', 'what it had is kept beside the reason');
  assert.deepEqual(podcastShows(FEEDS, new Map(), new Set()), [], 'nothing read yet, nothing failed: no shows');
});

test('shows can be put in order of name instead, ignoring case and counting numbers as numbers', () => {
  assert.deepEqual(podcastShows(FEEDS, GOT, new Set(), 'name').map((s) => s.title), ['Apple hour', 'Broken show', 'mango', 'zebra talk']);
  const n = [{ id: 'a', title: 'Show 10' }, { id: 'b', title: 'Show 9' }], g = new Map([['a', { items: [ep('1', '2025-01-01T00:00:00.000Z')] }], ['b', { items: [ep('1', '2025-01-01T00:00:00.000Z')] }]]);
  assert.deepEqual(podcastShows(n, g, new Set(), 'name').map((s) => s.title), ['Show 9', 'Show 10']);
  assert.deepEqual(podcastShows(n, g, new Set()).map((s) => s.title), ['Show 9', 'Show 10'], 'the same last date: by name');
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

test('a show named before names were read as words ("NYT &gt; Top Stories") reads as words, on the show and on its episodes', () => {
  const shows = podcastShows([{ id: 'n', title: 'NYT &gt; Top Stories', url: 'https://a.test/n' }, { id: 'u', title: '', url: 'https://a.test/u' }], new Map([['n', { items: [ep('1', '2026-01-01T00:00:00.000Z')] }], ['u', { items: [ep('2', '2025-01-01T00:00:00.000Z')] }]]), new Set());
  assert.equal(shows[0].title, 'NYT > Top Stories'); assert.equal(shows[0].episodes[0].feed, 'NYT > Top Stories');
  assert.equal(shows[1].title, 'a.test', 'no name: its site, never the address, which can be a secret');
});

test('an episode a show lists opens, however far down a feed of words and sound it stands', () => {
  const items = Array.from({ length: 70 }, (_, n) => ep(String(n), '2025-01-' + String(1 + (n % 28)).padStart(2, '0') + 'T00:00:00.000Z', n === 65));
  const feeds = [{ id: 'm', title: 'Mixed' }], got = new Map([['m', { items }]]);
  assert.deepEqual(podcastShows(feeds, got, new Set())[0].episodes.map((i) => i.key), ['m|65']);
  assert.equal(showEpisode(feeds, got, 'm|65').audio, 'https://a.test/65.mp3');
  assert.equal(showEpisode(feeds, got, 'm|64'), null, 'words alone are not an episode');
});
