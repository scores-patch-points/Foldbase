// Mail, feeds and calendars are written by strangers. Reading them takes time in step with their length, whatever they hold, and one that cannot be read does not hold back the next.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseMessage, htmlWords, emailOf } from '../mime.mjs';
import { readFeed, feedsIn } from '../feeds.mjs';

const MB = 1e6, times = (s) => s.repeat(Math.ceil(MB / s.length));
const mail = (html, head = '') => parseMessage(new TextEncoder().encode(`From: a@b.co\r\nSubject: x\r\nMessage-ID: <1@b>\r\n${head}Content-Type: text/html\r\n\r\n${html}`));
const feed = (x) => readFeed(x, 'https://a.example/');
const CASES = {
  'mail: only <': () => mail(times('<')), 'mail: <head> never closed': () => mail(times('<head>')), 'mail: <script never ended': () => mail(times('<script ')), 'mail: tags opened in tags': () => mail(times('<br <p ')),
  'mail: a line to of commas': () => mail('x', `To: ${times(',').slice(0, 2e5)}\r\n`), 'mail: quotes to': () => mail('x', `To: ${times('",').slice(0, 2e5)}\r\n`), 'an address with no at': () => emailOf(times('a')),
  'feed: items never closed': () => feed(`<rss>${times('<item>')}`), 'feed: cdata never closed': () => feed(`<rss><item><title>a</title><description>${times('<![CDATA[')}</description></item></rss>`),
  'feed: blank lines': () => feed(`<rss><item><title>a</title><description><![CDATA[<p>${times('\n')}x]]></description></item></rss>`), 'feed: spaces': () => feed(`<rss><item><title>a</title><description><![CDATA[<p>${times(' ')}x]]></description></item></rss>`),
  'feed: links never closed': () => feed(`<rss><item><title>a</title>${times('<link ')}</item></rss>`), 'page: links never closed': () => feedsIn(times('<link '), 'https://a.example/'),
};
for (const [name, run] of Object.entries(CASES)) test(`a megabyte is read at once: ${name}`, () => { const t = process.cpuUsage(); run(); const ms = process.cpuUsage(t).user / 1000; assert.ok(ms < 2000, `${Math.round(ms)} ms`); });

test('ordinary markup still reads as its words', () => {
  assert.equal(htmlWords('<html><head><title>no</title></head><body><P class="a">Hello <b>you</b></P><p>5 &lt; 6 &amp; more<br/>next</p><script>bad()</script></body>'), 'Hello you\n5 < 6 & more\nnext');
  assert.equal(htmlWords('a < b'), 'a < b'); assert.equal(htmlWords('<header>Top</header>x'), 'Topx');
  const m = parseMessage(new TextEncoder().encode('From: a@b.co\r\nTo: "Last, First" <f@b.co>, c@d.co\r\nSubject: x\r\n\r\nhi')); assert.deepEqual(m.to, ['"Last, First" <f@b.co>', 'c@d.co']);
  const f = feed('<rss><channel><title>T &amp; Co</title><item><title><![CDATA[A <b>b</b>]]></title><link>https://a.example/1</link><enclosure url="https://a.example/1.mp3?a=1&amp;b=2" type="audio/mpeg"/><description>&lt;p&gt;one&lt;/p&gt;\n&lt;p&gt;two&lt;/p&gt;</description></item></channel></rss>');
  assert.equal(f.title, 'T & Co'); assert.equal(f.items[0].title, 'A b'); assert.equal(f.items[0].audio, 'https://a.example/1.mp3?a=1&b=2'); assert.equal(f.items[0].text, 'one\ntwo');
  const a = feed('<feed><title>F</title><entry><title>E</title><link rel="alternate" href="https://a.example/e"/><id>9</id></entry></feed>'); assert.equal(a.items[0].link, 'https://a.example/e');
});
test('a calendar rule the page could never finish drawing is not drawn as a rule', () => {
  const src = fs.readFileSync(new URL('../people.js', import.meta.url), 'utf8'), line = src.slice(src.indexOf('const gridRule'), src.indexOf('\n', src.indexOf('const gridRule'))), rule = new Function(`${line}\nreturn gridRule;`)();
  for (const r of ['FREQ=SECONDLY', 'FREQ=MINUTELY;COUNT=9', 'FREQ=HOURLY', 'FREQ=DAILY;INTERVAL=0', 'FREQ=DAILY;BYSECOND=1,2,3', '', undefined, 'nonsense']) assert.equal(rule(r), '', String(r));
  for (const r of ['FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO,TU;INTERVAL=2', 'FREQ=YEARLY;BYMONTH=12;INTERVAL=10']) assert.equal(rule(r), r);
});
