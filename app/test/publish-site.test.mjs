// publish-site.mjs: a public website from what a person made public, and from nothing else. Run on a real space, with the page's own kinds.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { model } from '../connect/data.mjs';
import { Session } from '../connect/session.mjs';
import { run } from '../connect/cli.mjs';
import { WORDS, ask } from './_words.mjs';
import { approve, buildSite, changed, checkDomain, foldSite, safeInline, withdraw, zipOf } from '../publish-site.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-site-'));
const opened = [];
after(() => { for (const s of opened) s.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
let n = 0;
async function space() {
  const s = await openSpace({ name: `site-${++n}`, backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, tab: 't1' });
  opened.push(s);
  s.append('ws+', { id: 'w1', name: 'My database' });
  return s;
}

const PRIVATE = 'PRIVATE7f3a';   // every private thing below carries it
function write(s, id, title, blocks, kind = 'doc') {
  s.append('doc+', { id, ws: 'w1', title, kind });
  let prev = null;
  blocks.forEach((b, i) => {
    const bid = `${id}-${i}`;
    s.append('blk+', { doc: id, id: bid, ...(typeof b === 'string' ? { t: 'p', x: b } : b), ...(prev ? { after: prev } : {}) });
    prev = bid;
  });
}
const doc = (s, id) => model(s).docs.find((d) => d.id === id);
const publish = (s, id) => s.append('site-page=', approve(s.view(), doc(s, id), s.owner()));
const hide = (s, id) => s.append('site-page=', withdraw(s.view(), { id }));
const site = (s) => buildSite(s.view(), s.owner());
const everything = (out) => out.files.map((f) => `${f.path}\n${f.text}`).join('\n') + Buffer.from(zipOf(out.files)).toString('utf8');
const fileNames = (out) => out.files.map((f) => f.path);

/** a space with one page meant for the world and private things of every kind around it */
async function garden() {
  const s = await space();
  s.append('space=', { name: `${PRIVATE} family` });
  write(s, 'd1', 'Garden notes', ['We grow basil.', { t: 'h1', x: 'This year' }, { t: 'todo', x: 'Buy a hose' }]);
  write(s, 'd2', `${PRIVATE} diary`, [`${PRIVATE} what the doctor said`]);
  write(s, 'n1', `${PRIVATE} note`, [`${PRIVATE} door code`], 'note');
  s.append('cmt+', { doc: 'd1', id: 'c1', x: `${PRIVATE} comment on the public page` });
  s.append('voice+', { doc: 'd1', hash: 'aa11' });
  s.append('voice-t=', { hash: 'aa11', text: `${PRIVATE} transcript of a voice note on the public page` });
  s.append('tb+', { id: 't1', ws: 'w1', name: `${PRIVATE} patients` });
  s.append('fld+', { tb: 't1', id: 'f1', n: `${PRIVATE} diagnosis`, t: 'text' });
  s.append('row+', { tb: 't1', id: 'r1', v: { f1: `${PRIVATE} a row` } });
  s.append('file+', { ws: 'w1', hash: 'bb22', name: `${PRIVATE}.pdf`, size: 3, type: 'application/pdf' });
  return s;
}

test('nothing is public until a person says so', async () => {
  const s = await garden();
  assert.deepEqual(site(s).files, [], 'no page, no domain file, nothing');
  s.append('site=', { title: 'Our garden', domain: 'example.org' });
  assert.deepEqual(site(s).files, [], 'naming a site publishes nothing');
});

test('only the approved page goes out: no private page, row, comment, transcript, file or name', async () => {
  const s = await garden();
  publish(s, 'd1');
  const out = site(s);
  assert.deepEqual(fileNames(out), ['index.html', '.nojekyll']);
  assert.match(out.files[0].text, /We grow basil\./);
  assert.match(out.files[0].text, /<h2>This year<\/h2>/);
  assert.match(out.files[0].text, /☐ Buy a hose/);
  assert.ok(!everything(out).includes(PRIVATE));
});

test('writing on a public page changes nothing public until it is approved again', async () => {
  const s = await garden();
  publish(s, 'd1');
  const before = site(s).files[0].text;
  s.append('blk+', { doc: 'd1', id: 'late', t: 'p', x: `${PRIVATE} added later` });
  s.append('doc=', { id: 'd1', title: `${PRIVATE} new title` });
  s.append('blk=', { doc: 'd1', id: 'd1-0', x: `${PRIVATE} rewritten` });
  assert.equal(site(s).files[0].text, before);
  assert.ok(changed(foldSite(s.view(), s.owner()).pages[0], doc(s, 'd1')), 'the screen can say it changed');
  s.append('blk=', { doc: 'd1', id: 'd1-0', x: 'We grow mint.' });
  s.append('doc=', { id: 'd1', title: 'Garden notes' });
  s.append('retract', { of: s.view().find((e) => e.op === 'blk+' && e.body.id === 'late').id });
  publish(s, 'd1');
  assert.match(site(s).files[0].text, /We grow mint\./);
  assert.ok(!changed(foldSite(s.view(), s.owner()).pages[0], doc(s, 'd1')));
  assert.ok(!everything(site(s)).includes(PRIVATE));
});

test('made private stays private, however often it goes back and forth', async () => {
  const s = await garden();
  const at = 1;   // the same instant every time: two marks must still be two entries
  for (let i = 0; i < 3; i++) {
    s.append('site-page=', approve(s.view(), doc(s, 'd1'), s.owner(), at));
    assert.equal(site(s).pages.length, 1, `public, round ${i}`);
    s.append('site-page=', withdraw(s.view(), { id: 'd1' }, at));
    assert.deepEqual(site(s).files, [], `private, round ${i}`);
  }
  assert.deepEqual(site(s).remove, ['index.html'], 'with nothing public, the old front page has to be deleted too');
});

test('every doubt is resolved toward private', async () => {
  const s = await garden();
  const approval = publish(s, 'd1');
  s.append('retract', { of: approval.id });
  assert.deepEqual(site(s).files, [], 'undoing the approval takes it back');

  publish(s, 'd1');
  const hidden = hide(s, 'd1');
  s.append('retract', { of: hidden.id });
  assert.deepEqual(site(s).files, [], 'undoing "make private" does not publish again');

  publish(s, 'd1');
  const stale = approve(s.view(), doc(s, 'd1'), s.owner(), 5);   // drawn up on a device that has not heard of what comes next
  hide(s, 'd1');
  s.append('site-page=', stale);
  assert.deepEqual(site(s).files, [], 'an approval that had not seen "make private" does not count');

  publish(s, 'd1');
  assert.equal(site(s).pages.length, 1);
  s.append('retract', { of: s.view().find((e) => e.op === 'doc+' && e.body.id === 'd1').id });
  assert.deepEqual(site(s).files, [], 'a deleted document is not exported');

  s.append('site-page=', { doc: 'd2', public: 'true', name: 'index', title: 't', blocks: [{ t: 'p', html: 'x' }] });
  s.append('site-page=', { doc: 'nobody', public: true, name: 'index', title: 't', blocks: [{ t: 'p', html: 'x' }] });
  assert.deepEqual(site(s).files, [], 'only a plain true, and only for a document that exists');
});

test('a link or key that opens the space is never published', async () => {
  const s = await space();
  write(s, 'a', 'Links', ['Join us: https://foldbase.org/#join=eodb-join:abc123']);
  write(s, 'b', 'Key', ['use eok_0123456789abcdef']);
  write(s, 'c', 'Fine', ['A normal link https://example.com/page?file=report.pdf']);
  assert.throws(() => approve(s.view(), doc(s, 'a'), s.owner()), /a link that opens your space/);
  assert.throws(() => approve(s.view(), doc(s, 'b'), s.owner()), /an API key/);
  assert.throws(() => approve(s.view(), { id: 'x', kind: 'doc', title: 'split', blocks: [{ t: 'p', x: '', h: 'eodb-<b>join:</b>zzz' }] }, s.owner()), /opens your space/);
  publish(s, 'c');
  // an entry another program wrote, around the screen: the builder holds it back all the same
  s.append('site-page=', { doc: 'a', public: true, name: 'links', title: 'Links', blocks: [{ t: 'p', html: '<a href="https://foldbase.org/#join=eodb-join:abc123">here</a>' }] });
  const out = site(s);
  assert.deepEqual(out.left, [{ doc: 'a', title: 'Links', why: 'a link that opens your space' }]);
  assert.ok(!everything(out).includes('eodb-join'));
});

test('what is in an entry cannot run as script or escape the folder', async () => {
  const s = await space();
  write(s, 'd', 'Page', ['x']);
  const hostile = { t: 'p', html: '<script>alert(1)</script><img src=x onerror=alert(2)><a href="javascript:alert(3)">link</a><b onclick="x()">bold</b><a href="https://example.com/" onmouseover="y()">ok</a>' };
  s.append('site-page=', { doc: 'd', public: true, name: '../../escape', title: 't', blocks: [hostile] });
  assert.deepEqual(site(s).files, [], 'a page whose address is not a plain name is not written');
  s.append('site-page=', { doc: 'd', public: true, name: 'index', title: '</title><script>alert(4)</script>', blocks: [hostile] });
  const html = site(s).files[0].text;
  for (const bad of ['<script', '<img', '<b on', 'href="javascript', 'onmouseover="y']) assert.ok(!html.includes(bad), `no ${bad}`);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /<a href="https:\/\/example\.com\/" rel="noopener">ok<\/a>/);
  assert.equal(safeInline('<b><i>open'), '<b><i>open</i></b>', 'marks are closed, so one paragraph cannot restyle the page');
  assert.equal(safeInline('a &amp;amp; &lt;b&gt;'), 'a &amp;amp; &lt;b&gt;', 'escaping twice changes nothing');
});

test('the first public page is the home page, and a page keeps its address', async () => {
  const s = await space();
  write(s, 'a', 'Home', ['welcome']);
  write(s, 'b', 'About us: the Garden!', ['about']);
  publish(s, 'a');
  publish(s, 'b');
  assert.deepEqual(fileNames(site(s)), ['index.html', 'about-us-the-garden.html', '.nojekyll']);
  assert.match(site(s).files[0].text, /<nav><a href="index\.html" aria-current="page">Home<\/a><a href="about-us-the-garden\.html">/);
  s.append('doc=', { id: 'b', title: 'Renamed' });
  publish(s, 'b');
  assert.ok(fileNames(site(s)).includes('about-us-the-garden.html'), 'renaming does not break links to it');
  hide(s, 'a');
  assert.deepEqual(fileNames(site(s)), ['index.html', 'about-us-the-garden.html', '.nojekyll'], 'with no home page, the front is a list');
  assert.match(site(s).files[0].text, /<li><a href="about-us-the-garden\.html">Renamed<\/a><\/li>/);
  assert.doesNotMatch(site(s).files[0].text, /welcome/);
  publish(s, 'a');
  assert.match(site(s).files[0].text, /welcome/);
  hide(s, 'b');
  assert.deepEqual(site(s).remove, ['about-us-the-garden.html'], 'what was public and is not now is named, to be deleted on GitHub');
});

test('the domain the person types', async () => {
  for (const [typed, domain] of [['Example.com', 'example.com'], ['https://www.example.co.uk/', 'www.example.co.uk'], ['bücher.example', 'xn--bcher-kva.example'], ['', '']]) assert.deepEqual(checkDomain(typed), { domain }, typed);
  for (const bad of ['localhost', '192.168.0.1', '[::1]', 'example.com/path', 'example.com:8080', 'me@example.com', 'two words.com', '*.example.com', 'name.github.io', 'a..b.com', '-a.com']) assert.ok(checkDomain(bad).error, bad);
  const s = await space();
  write(s, 'a', 'Home', ['hi']);
  publish(s, 'a');
  s.append('site=', { title: 'S', domain: 'www.example.org' });
  assert.equal(site(s).files.find((f) => f.path === 'CNAME').text, 'www.example.org\n');
  s.append('site=', { title: 'S', domain: 'not a domain\nevil' });   // written around the screen
  assert.ok(!fileNames(site(s)).includes('CNAME'));
});

test('the zip opens', async (t) => {
  const s = await garden();
  publish(s, 'd1');
  const zip = path.join(tmp, 'site.zip'), out = path.join(tmp, 'unzipped'), files = site(s).files;
  fs.writeFileSync(zip, zipOf(files));
  try { execFileSync('unzip', ['-q', zip, '-d', out]); } catch (e) { if (e.code === 'ENOENT') return t.skip('no unzip here'); throw e; }
  for (const f of files) assert.equal(fs.readFileSync(path.join(out, f.path), 'utf8'), f.text);
});

/** serve a folder the way Pages does: / is index.html, and a page answers with or without .html */
async function serveFolder(folder) {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1) || 'index.html';
    const file = [name, `${name}.html`].map((f) => path.join(folder, f)).find((f) => path.dirname(f) === folder && fs.existsSync(f));
    res.writeHead(file ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(file ? fs.readFileSync(file) : 'not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { get: async (p) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`); return { status: r.status, text: await r.text() }; }, close: () => server.close() };
}

test('from a space to a folder on disk, served: `foldbase site`', async () => {
  const dir = path.join(tmp, 'space'), folder = path.join(tmp, 'pages');
  const session = new Session({ dir, write: true, words: WORDS });
  const s = await session.create({ name: 'Garden' });
  write(s, 'a', 'Home', ['welcome']);
  write(s, 'b', 'Hours', ['Saturdays']);
  write(s, 'c', `${PRIVATE} budget`, [`${PRIVATE} amounts`]);
  publish(s, 'a');
  publish(s, 'b');
  s.append('site=', { title: 'Our garden', domain: 'garden.example' });
  await s.settle();
  await session.close();
  const cli = async (...argv) => { let got; await run(['site', ...argv, '--dir', dir], { env: {}, ask, out: (v) => { got = v; } }); return got; };

  const leased = path.join(tmp, 'leased');
  await assert.rejects(run(['site', leased, '--dir', dir], { env: {}, ask: async () => 'not the words', out: () => {} }), /not the words/);
  assert.ok(!fs.existsSync(leased), 'whoever has not the words is given no site');

  const first = await cli(folder);
  assert.equal(first.domain, 'garden.example');
  assert.deepEqual(fs.readdirSync(folder).sort(), ['.nojekyll', 'CNAME', 'hours.html', 'index.html']);
  for (const f of fs.readdirSync(folder)) assert.ok(!fs.readFileSync(path.join(folder, f), 'utf8').includes(PRIVATE), f);
  const web = await serveFolder(folder);
  try {
    assert.match((await web.get('/')).text, /welcome/);
    assert.match((await web.get('/hours')).text, /Saturdays/);
    assert.equal((await web.get('/CNAME')).text, 'garden.example\n');
    assert.equal((await web.get('/private7f3a-budget')).status, 404);
  } finally { web.close(); }

  const again = new Session({ dir, write: true, words: WORDS });
  const s2 = await again.get();
  hide(s2, 'b');
  await s2.settle();
  await again.close();
  const second = await cli(folder);
  assert.deepEqual(second.removed, ['hours.html']);
  assert.ok(!fs.existsSync(path.join(folder, 'hours.html')), 'a page made private leaves the folder');

  const last = new Session({ dir, write: true, words: WORDS });
  const s3 = await last.get();
  hide(s3, 'a');
  await s3.settle();
  await last.close();
  assert.deepEqual((await cli(folder)).removed.sort(), ['hours.html', 'index.html']);
  assert.ok(!fs.existsSync(path.join(folder, 'index.html')), 'nothing public leaves no page behind');

  const other = path.join(tmp, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'taxes.pdf'), 'x');
  await assert.rejects(cli(other), /other files/);
});
