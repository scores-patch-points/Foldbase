// Site walls: public pages need no key; login/group pages need a named key and
// disclose only to that reader. Static export writes public full, gated as shells.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLog, say } from './db.mjs';
import { defineSite, pageAccess, canReadPage, renderPage, renderSinglePageHtml, renderSiteHtml, exportSite } from './site.mjs';
import { lend, group } from './grant.mjs';
import { serve } from './api.mjs';
import { issueKey } from './apikeys.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TMP = process.env.TEST_TMP || path.join(here, '.test-tmp-site');
const dir = path.join(TMP, 'db');

async function setup() {
  fs.rmSync(TMP, { recursive: true, force: true });
  const alice = await openLog({ dir, writer: 'alice', store: 'lazy' });
  await say(alice, 'add', 'post:1', { title: 'Hello', text: 'world' });
  await say(alice, 'add', 'post:2', { title: 'Members', text: 'secret' });
  await defineSite(alice, { title: 'T', pages: [
    { path: '/', title: 'News', kind: 'post', access: 'public' },
    { path: '/members', title: 'Members', kind: 'post', access: 'login' },
    { path: '/friends', title: 'Friends', kind: 'post', access: 'group:friends' },
  ] });
  await lend(alice, { to: '*', scope: { addr: 'post:1' }, can: ['read'] });
  await lend(alice, { to: 'bob', scope: { addr: 'post:2' }, can: ['read'] });
  await group(alice, 'friends', ['bob']);
  return alice;
}
const open = (w) => openLog({ dir, writer: w, store: 'lazy' });

test('access parses; unset stays public (as before)', () => {
  assert.equal(pageAccess({}), 'public');
  assert.equal(pageAccess({ access: 'login' }), 'login');
  assert.equal(pageAccess({ access: 'group:friends' }), 'group:friends');
  assert.throws(() => pageAccess({ access: 'friends' }), /public.*login.*group/);
});

test('gate: public for everyone; login needs a named key; group needs membership', async () => {
  await setup();
  assert.equal(canReadPage({ access: 'public' }, '*', { authed: false }), true);
  assert.equal(canReadPage({ access: 'login' }, '*', { authed: false }), false);
  assert.equal(canReadPage({ access: 'login' }, 'bob', { authed: false }), false);
  assert.equal(canReadPage({ access: 'login' }, 'bob', { authed: true }), true);
  const { liveKind } = await import('./grant.mjs');
  const rows = await liveKind(dir, 'group');
  const groups = new Map(rows.map((g) => [g.body.name, g.body.members || []]));
  assert.equal(canReadPage({ access: 'group:friends' }, 'bob', { authed: true, groups }), true);
  assert.equal(canReadPage({ access: 'group:friends' }, 'carol', { authed: true, groups }), false);
});

test('render: gated pages hide rows without a named key, disclose per reader with one', async () => {
  await setup();
  const pub = await renderPage(dir, { kind: 'post', access: 'public' }, { reader: '*', authed: false });
  assert.equal(pub.gated, null);
  const wall = await renderPage(dir, { kind: 'post', access: 'login' }, { reader: '*', authed: false });
  assert.equal(wall.gated, 'login');
  assert.deepEqual(wall.cards, []);
  const bob = await renderPage(dir, { kind: 'post', access: 'login' }, { reader: 'bob', authed: true });
  assert.equal(bob.gated, undefined);
  const addrs = bob.cards.map((c) => c.addr);
  assert.ok(addrs.includes('post:1') && addrs.includes('post:2'));
  const one = await renderSinglePageHtml(dir, '/members', { reader: '*', authed: false });
  assert.equal(one.status, 401);
  const two = await renderSinglePageHtml(dir, '/members', { reader: 'bob', authed: true });
  assert.equal(two.status, 200);
  assert.equal((await renderSinglePageHtml(dir, '/nope', { reader: '*', authed: false })).status, 404);
  const html = await renderSiteHtml(dir, { reader: '*', authed: false });
  assert.match(html, /login needed/);
});

test('export: public pages full, gated pages login shells with no rows', async () => {
  await setup();
  const out = await exportSite(dir, path.join(TMP, 'out'));
  assert.equal(out.pages.length, 3);
  const byPath = new Map(out.pages.map((p) => [p.path, p]));
  assert.equal(byPath.get('/').status, 'public');
  assert.equal(byPath.get('/members').status, 'login-shell');
  const pub = fs.readFileSync(path.join(TMP, 'out', 'index.html'), 'utf8');
  assert.match(pub, /Hello/);
  const shell = fs.readFileSync(path.join(TMP, 'out', 'members.html'), 'utf8');
  assert.match(shell, /Login needed/);
  assert.doesNotMatch(shell, /secret/);
  await open('bob');
});

test('export: a private row cannot leak — not its words, its address or its field names', async () => {
  const alice = await setup();
  await say(alice, 'add', 'contact:ana-surgery', { diagnosis: 'PRIVATE-DIAGNOSIS' });          // shared with no one
  await say(alice, 'add', 'post:3', { title: 'PRIVATE-SEALED' }, { seal: true });
  await lend(alice, { to: '*', scope: { kind: 'post' }, can: ['read'] });                        // the kind shared later
  await lend(alice, { to: '*', scope: { view: 'front-page' }, can: ['read'] });                  // a grant narrowed to a view
  await defineSite(alice, { title: 'T', pages: [{ path: '/', access: 'public' }, { path: '/posts', kind: 'post' }, { path: '/friends', access: 'group:secretclub' }] });
  const to = path.join(TMP, 'leak');
  fs.mkdirSync(to, { recursive: true });
  fs.writeFileSync(path.join(to, 'posts.html'), 'from an earlier export');
  const out = await exportSite(dir, to);
  assert.equal(out.pages[1].status, 'left-out: not marked public');
  assert.ok(!fs.existsSync(path.join(to, 'posts.html')), 'a page not marked public has no file');
  const all = fs.readdirSync(to).map((f) => fs.readFileSync(path.join(to, f), 'utf8')).join('\n');
  for (const no of ['ana-surgery', 'diagnosis', 'PRIVATE-DIAGNOSIS', 'PRIVATE-SEALED', 'post:3', 'secretclub']) assert.ok(!all.includes(no), no);
  assert.match(all, /Hello/, 'what was shared with everyone is still there');
});

test('export: with no site defined, nothing is exported', async () => {
  fs.rmSync(TMP, { recursive: true, force: true });
  const alice = await openLog({ dir, writer: 'alice', store: 'lazy' });
  await say(alice, 'add', 'contact:ana', { phone: 'PRIVATE-PHONE' });
  const out = await exportSite(dir, path.join(TMP, 'none'));
  assert.deepEqual(out.pages.map((p) => p.status), ['left-out: not marked public']);
  assert.deepEqual(fs.readdirSync(path.join(TMP, 'none')), []);
});

test('http: /site serves public with no key; gated pages 401 without one, 200 with the reader\u2019s key', async () => {
  await setup();
  const s = await serve(dir, { site: true, port: 0 });
  try {
    const get = async (p, key) => {
      const res = await fetch(`http://127.0.0.1:${s.port}${p}`, { headers: key ? { authorization: `Bearer ${key}` } : {} });
      return { status: res.status, text: await res.text() };
    };
    const pub = await get('/site/');
    assert.equal(pub.status, 200);
    assert.match(pub.text, /Hello/);
    assert.doesNotMatch(pub.text, /post:2|secret/, 'a stranger is not told of rows that were not shared with everyone');
    const wall = await get('/site/members');
    assert.equal(wall.status, 401);
    assert.match(wall.text, /Login needed/);
    assert.doesNotMatch(wall.text, /secret/);
    const { raw } = issueKey(dir, { name: 'bob-key', writer: 'bob' });
    const open = await get('/site/members', raw);
    assert.equal(open.status, 200);
    assert.match(open.text, /Members/);
  } finally {
    await s.close();
  }
});
