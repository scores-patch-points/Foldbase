// Publishing a website to the person's own GitHub and Codeberg: the signed bundle, one press to both, their domain, and the service worker that reads the
// other copy when a host does not answer. Against stand-in servers on this computer (site-hosts-standin.mjs); nothing here reaches a real host.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { model } from '../connect/data.mjs';
import { approve, withdraw } from '../publish-site.mjs';
import { LIST, REGISTER, checkCopy, makeBundle, newSiteKey, reader, signList, workerText } from '../site-bundle.mjs';
import { checkToken, dnsRecords, parseRepo, parseServer, serverLine } from '../site-hosts.mjs';
import { serveSite } from '../site-server.mjs';
import { blank, connect, connectOwn, liveAt, siteKey, places, publishSite, readState } from '../site-publish.mjs';
import * as Stand from './site-hosts-standin.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), app = path.join(here, '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], servers = [];
after(() => { for (const s of opened) s.close(); for (const s of servers) s.close(); });
let n = 0;
async function space(backends = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }, name = `anywhere-${++n}`) {
  const s = await openSpace({ name, ...backends, cells, tab: 't1' });
  opened.push(s);
  return s;
}
function write(s, id, title, text) {
  s.append('doc+', { id, ws: 'w1', title, kind: 'doc' });
  s.append('blk+', { doc: id, id: `${id}-0`, t: 'p', x: text });
}
const show = (s, id) => s.append('site-page=', approve(s.view(), model(s).docs.find((d) => d.id === id), s.owner()));
const hide = (s, id) => s.append('site-page=', withdraw(s.view(), { id }));
function rewrite(s, id, text) {
  s.append('blk=', { doc: id, id: `${id}-0`, x: text });
  show(s, id);
}

const GH = 'https://alice.github.io/garden/', CB = 'https://alice.codeberg.page/garden/';
/** two hosts, a browser's view of them, a space with a website of two pages, and a device that keeps `state` */
async function setup({ github = {}, codeberg = {}, both = true } = {}) {
  const gh = await Stand.github(github).start(), cb = await Stand.codeberg(codeberg).start();
  servers.push(gh, cb);
  const net = Stand.internet({ github: gh, codeberg: cb }), s = await space();
  s.append('ws+', { id: 'w1', name: 'My database' });
  write(s, 'home', 'Our garden', 'We grow basil.');
  write(s, 'hours', 'Hours', 'Saturdays.');
  show(s, 'home'); show(s, 'hours');
  const state = blank(), kept = [];
  const save = async (x) => { kept.push(JSON.stringify(x)); };
  const opts = { save, fetch: net.fetch, judge: async (texts) => texts.map(() => []) };   // the gate has its own tests (live-gate.test.mjs)
  await connect(state, 'github', { repo: `${gh.owner}/${gh.repo}`, token: gh.token }, opts);
  if (both) await connect(state, 'codeberg', { repo: `https://codeberg.org/${cb.owner}/${cb.repo}`, token: cb.token }, opts);
  return { gh, cb, net, s, state, kept, opts, publish: async (more = {}) => { await s.settle(); return publishSite(state, s.view(), { ...opts, who: s.owner(), ...more }); } };   // settled first: what was just written shows in the view a moment later
}
const check = (w, place) => checkCopy(place, w.state.key.pub, { fetch: w.net.fetch });
const read = async (w, url) => { const r = await w.net.fetch(url); return { status: r.status, text: await r.text() }; };

/* ---- the bundle ---- */

test('a bundle is the pages, sw.js and a list of their hashes signed by the site’s own key', async () => {
  const key = await newSiteKey();
  const page = { path: 'index.html', text: `<!doctype html>\n<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><title>x</title></head><body>hi</body></html>\n` };
  const { files, body } = await makeBundle([page], { key, seq: 7, mirrors: [GH, CB], at: '2026-12-15T00:00:00.000Z' });
  assert.deepEqual(files.map((f) => f.path), ['index.html', 'sw.js', LIST]);
  const read = await reader(crypto.subtle, key.pub).read(files[2].text);
  assert.deepEqual(read, body);
  assert.equal(read.seq, 7);
  assert.deepEqual(read.mirrors, [GH, CB]);
  for (const f of files.slice(0, 2)) assert.equal(read.files[f.path], createHash('sha256').update(f.text).digest('hex'), f.path);
  assert.ok(!files[2].text.includes(key.jwk.d), 'the secret half of the key is not in what is published');
  assert.ok(!files.some((f) => f.text.includes(key.jwk.d)));
});

test('a published page may run the one line that keeps the service worker, and no other script', async () => {
  const w = await setup();
  assert.ok((await w.publish()).ok);
  const html = w.gh.files().get('index.html').toString();
  const hash = createHash('sha256').update(REGISTER).digest('base64');
  assert.ok(html.includes(`default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; script-src 'sha256-${hash}'; worker-src 'self'"`));
  assert.equal(html.split('<script').length, 2, 'one script tag');
  assert.ok(html.includes(`<script>${REGISTER}</script></head>`));
});

test('a list that was altered, signed by another key, or names a path is not read', async () => {
  const key = await newSiteKey(), stranger = await newSiteKey();
  const R = reader(crypto.subtle, key.pub);
  const good = { v: 1, site: key.pub, seq: 2, at: 'now', mirrors: [GH], files: { 'index.html': 'a'.repeat(64) } };
  const text = await signList(good, key);
  assert.ok(await R.read(text));
  const outer = JSON.parse(text);
  assert.equal(await R.read(JSON.stringify({ ...outer, body: outer.body.replace('"seq":2', '"seq":9') })), null, 'one character changed');
  assert.equal(await R.read(await signList(good, stranger)), null, 'another key');
  assert.equal(await R.read(await signList({ ...good, site: stranger.pub }, key)), null, 'signed for another site');
  assert.equal(await R.read(await signList({ ...good, files: { '../other/index.html': 'a'.repeat(64) } }, key)), null, 'a file outside the folder');
  assert.equal(await R.read(await signList({ ...good, mirrors: ['http://example.org/'] }, key)), null, 'a copy that is not over https');
  assert.equal(await R.read(await signList({ ...good, mirrors: ['javascript:alert(1)'] }, key)), null);
  assert.equal(await R.read('<p>There is no site here.</p>'), null);
});

/* ---- one press ---- */

test('one press puts the same website on both hosts, and a stranger’s read of either checks against the site’s key', async () => {
  const w = await setup();
  const out = await w.publish();
  assert.deepEqual(out.results, { github: { ok: true }, codeberg: { ok: true } });
  const gh = w.gh.files(), cb = w.cb.files();
  assert.deepEqual([...gh.keys()].sort(), ['.nojekyll', 'hours.html', 'index.html', LIST, 'sw.js']);
  assert.deepEqual([...cb.keys()].sort(), ['hours.html', 'index.html', LIST, 'sw.js'], 'and nothing of the branch it was cut from');
  for (const name of cb.keys()) assert.equal(cb.get(name).toString(), gh.get(name).toString(), `${name} is the same bytes`);
  assert.deepEqual(await check(w, GH), { ok: true, seq: out.seq, gone: false, problem: '', altered: [], missing: [] });
  assert.deepEqual(await check(w, CB), { ok: true, seq: out.seq, gone: false, problem: '', altered: [], missing: [] });
  assert.equal(await liveAt(GH, w.state, { fetch: w.net.fetch }), 'live');
  assert.equal(await liveAt(CB, w.state, { fetch: w.net.fetch }), 'live');
  assert.match((await read(w, CB)).text, /We grow basil\./);
  assert.match((await read(w, `${GH}hours.html`)).text, /Saturdays\./);
});

test('a tampered copy is refused, whichever host it is on', async () => {
  const w = await setup();
  await w.publish();
  w.cb.tamper(CB, 'index.html', '<p>Send money here.</p>');
  const bad = await check(w, CB);
  assert.equal(bad.ok, false);
  assert.equal(bad.problem, 'altered');
  assert.deepEqual(bad.altered, ['index.html']);
  assert.equal(await liveAt(CB, w.state, { fetch: w.net.fetch }), 'altered');
  assert.ok((await check(w, GH)).ok, 'the other copy still checks');
  w.gh.tamper(LIST, await signList({ v: 1, site: w.state.key.pub, seq: w.state.seq + 5, at: 'x', mirrors: [], files: {} }, await newSiteKey()));
  assert.equal((await check(w, GH)).problem, 'not signed by this site');
  assert.equal(await liveAt(GH, w.state, { fetch: w.net.fetch }), 'other');
});

test('the branch on GitHub holds the website as it is now: a new commit with no parent, naming no person', async () => {
  const w = await setup();
  await w.publish();
  rewrite(w.s, 'home', 'We grow mint.');
  await w.publish();
  assert.deepEqual(w.gh.head().parents, []);
  assert.deepEqual(w.gh.head().author, { name: 'website', email: 'website@example.invalid' });
  assert.deepEqual(w.gh.head().committer, { name: 'website', email: 'website@example.invalid' });
  assert.match(w.gh.files().get('index.html').toString(), /We grow mint\./);
  assert.match(w.cb.files().get('index.html').toString(), /We grow mint\./);
});

test('a page made private is not on either host after the next press', async () => {
  const w = await setup();
  await w.publish();
  hide(w.s, 'hours');
  assert.ok((await w.publish()).ok);
  assert.equal((await read(w, `${GH}hours.html`)).status, 404);
  assert.equal((await read(w, `${CB}hours.html`)).status, 404);
});

test('each signed list has a higher number than the last, and higher than what a host already holds', async () => {
  const w = await setup();
  const a = await w.publish({ now: 5_000_000 }), b = await w.publish({ now: 5_000_000 });
  assert.equal(b.seq, a.seq + 1, 'the same second twice');
  w.state.seq = 3;   // a device that was restored from an old backup
  const c = await w.publish({ now: 4_000_000 });
  assert.equal(c.seq, b.seq + 1);
});

test('a repository with no commits yet on GitHub or Codeberg takes the website', async () => {
  const w = await setup({ github: { files: null }, codeberg: { files: null } });
  assert.deepEqual((await w.publish()).results, { github: { ok: true }, codeberg: { ok: true } });
  assert.ok((await check(w, GH)).ok);
  assert.ok((await check(w, CB)).ok);
});

/* ---- a host down ---- */

test('GitHub down: the press still publishes to Codeberg and says which did not take it', async () => {
  const w = await setup();
  await w.publish();
  w.gh.off();
  rewrite(w.s, 'home', 'We grow mint.');
  const out = await w.publish();
  assert.equal(out.ok, true);
  assert.deepEqual(out.results, { github: { ok: false, error: 'GitHub did not answer.', code: 'down' }, codeberg: { ok: true } });
  assert.match((await read(w, CB)).text, /We grow mint\./);
  assert.ok((await check(w, CB)).ok);
  assert.equal(await liveAt(GH, w.state, { fetch: w.net.fetch }), 'off');
  w.gh.on();
  assert.equal(await liveAt(GH, w.state, { fetch: w.net.fetch }), 'older', 'back up, with what it had');
  assert.ok((await w.publish()).results.github.ok, 'and the next press catches it up');
  assert.match((await read(w, GH)).text, /We grow mint\./);
});

test('Codeberg down: the press still publishes to GitHub', async () => {
  const w = await setup();
  await w.publish();
  w.cb.off();
  rewrite(w.s, 'home', 'We grow mint.');
  const out = await w.publish();
  assert.deepEqual(out.results.codeberg, { ok: false, error: 'Codeberg did not answer.', code: 'down' });
  assert.match((await read(w, GH)).text, /We grow mint\./);
});

test('both down: nothing is claimed', async () => {
  const w = await setup();
  await w.publish();
  const before = JSON.stringify(w.state.last);
  w.gh.off(); w.cb.off();
  const out = await w.publish();
  assert.equal(out.ok, false);
  assert.equal(JSON.stringify(w.state.last), before);
});

/* ---- what is not ours to replace ---- */

test('a repository that already has someone’s files where the website would go is refused when it is connected, and untouched', async () => {
  const gh = await Stand.github().start(), cb = await Stand.codeberg().start();
  servers.push(gh, cb);
  gh.refs.set('gh-pages', gh.commitOf({ 'thesis.html': 'years of work' }));
  const net = Stand.internet({ github: gh, codeberg: cb }), state = blank();
  await assert.rejects(connect(state, 'github', { repo: 'alice/garden', token: gh.token }, { fetch: net.fetch, save: async () => {} }), /already has other files where the website would go \(thesis\.html\)/);
  assert.deepEqual(state.hosts, {});
  assert.equal(gh.files().get('thesis.html').toString(), 'years of work');
});

test('a website signed by another key is left alone until the person says to replace it', async () => {
  const w = await setup({ both: false });
  await w.publish();
  const before = w.gh.files().get(LIST).toString();
  w.state.key = await newSiteKey();   // as on another device
  const out = await w.publish();
  assert.equal(out.ok, false);
  assert.equal(out.results.github.code, 'other-key');
  assert.equal(w.gh.files().get(LIST).toString(), before);
  assert.ok((await w.publish({ replace: ['github'] })).ok);
  assert.ok((await check(w, GH)).ok);
});

test('if the branch moves between looking and writing, nothing is forced over it', async () => {
  const w = await setup({ both: false });
  await w.publish();
  rewrite(w.s, 'home', 'We grow mint.');
  let once = false;
  const racing = async (url, init) => {
    if (!once && init?.method === 'POST' && String(url).endsWith('/git/commits')) { once = true; w.gh.refs.set('gh-pages', w.gh.commitOf({ 'other.html': 'from elsewhere' })); }
    return w.net.fetch(url, init);
  };
  const out = await w.publish({ fetch: racing });
  assert.equal(out.results.github.code, 'moved');
  assert.equal(w.gh.files().get('other.html').toString(), 'from elsewhere');
});

test('nothing public, nothing sent', async () => {
  const w = await setup();
  hide(w.s, 'home'); hide(w.s, 'hours');
  const calls = w.net.asked.length;
  await assert.rejects(w.publish(), /Nothing is public yet/);
  assert.equal(w.net.asked.length, calls);
});

test('taking the website down puts a signed note that it is gone on both hosts, and removes the pages', async () => {
  const w = await setup();
  await w.publish();
  const out = await w.publish({ gone: true });
  assert.deepEqual(out.results, { github: { ok: true }, codeberg: { ok: true } });
  for (const place of [GH, CB]) {
    const c = await check(w, place);
    assert.ok(c.ok && c.gone, place);
    assert.match((await read(w, place)).text, /This website was taken down\./);
    assert.equal((await read(w, `${place}hours.html`)).status, 404);
  }
  assert.equal(await liveAt(GH, w.state, { fetch: w.net.fetch }), 'gone');
});

/* ---- credentials ---- */

test('only fine-grained GitHub tokens are taken, and a whole-address repository is refused', () => {
  assert.ok(checkToken('github', 'ghp_abc123').error);
  assert.ok(checkToken('github', 'gho_abc123').error);
  assert.deepEqual(checkToken('github', ' github_pat_abc '), { token: 'github_pat_abc' });
  assert.deepEqual(parseRepo('github', 'https://github.com/Alice/garden.git'), { owner: 'Alice', repo: 'garden' });
  assert.deepEqual(parseRepo('codeberg', 'alice/garden/'), { owner: 'alice', repo: 'garden' });
  assert.ok(parseRepo('github', 'alice/Alice.github.io').error);
  assert.ok(parseRepo('codeberg', 'alice/pages').error);
  for (const bad of ['', 'garden', 'a/b/c', 'https://evil.example/a/b', 'a b/c', '../x']) assert.ok(parseRepo('github', bad).error, bad);
});

test('a private repository and a bad token are said plainly', async () => {
  const gh = await Stand.github({ isPrivate: true }).start(), cb = await Stand.codeberg().start();
  servers.push(gh, cb);
  const net = Stand.internet({ github: gh, codeberg: cb }), o = { fetch: net.fetch, save: async () => {} };
  await assert.rejects(connect(blank(), 'github', { repo: 'alice/garden', token: gh.token }, o), /is private\. A website needs a public repository/);
  await assert.rejects(connect(blank(), 'codeberg', { repo: 'alice/garden', token: 'wrong' }, o), /Codeberg did not accept the token/);
});

test('each token goes to its own host’s API, in a header, and nowhere else: not a body, an address, the published files or the log', async () => {
  const w = await setup();
  await w.publish();
  rewrite(w.s, 'home', 'We grow mint.');
  await w.publish();
  for (const kind of ['github', 'codeberg']) await liveAt(kind === 'github' ? GH : CB, w.state, { fetch: w.net.fetch });
  const owns = { [w.gh.token]: 'https://api.github.com', [w.cb.token]: 'https://codeberg.org' };
  for (const [token, origin] of Object.entries(owns)) {
    for (const r of w.net.asked) {
      assert.ok(!r.url.includes(token), 'no token in an address');
      assert.ok(!(r.body || '').includes(token), 'no token in a body');
      if (JSON.stringify(r.headers).includes(token)) assert.equal(r.origin, origin, `the token for ${origin} was sent to ${r.origin}`);
    }
    assert.ok(w.net.asked.some((r) => r.origin === origin && JSON.stringify(r.headers).includes(token)));
  }
  const secrets = [w.gh.token, w.cb.token, w.state.key.jwk.d];
  const published = [...w.gh.files(), ...w.cb.files()].map(([name, b]) => `${name}\n${b}`).join('\n');
  const uploaded = w.net.asked.map((r) => (r.body ? r.body : '')).join('\n');
  const log = JSON.stringify(w.s.view());
  for (const x of secrets) {
    assert.ok(!published.includes(x), 'not in the published files');
    assert.ok(!uploaded.includes(x) && !uploaded.includes(Buffer.from(x).toString('base64')), 'not in anything uploaded');
    assert.ok(!log.includes(x), 'not in the log');
  }
});

test('requests to GitHub use only headers its preflight allows', async () => {
  const w = await setup({ both: false });
  await w.publish();
  const allowed = new Set(['accept', 'authorization', 'content-type', 'if-match', 'if-modified-since', 'if-none-match', 'if-unmodified-since', 'x-requested-with']);
  for (const r of w.net.asked) for (const h of Object.keys(r.headers)) assert.ok(allowed.has(h.toLowerCase()), `${h} on ${r.method} ${r.url}`);
});

test('the device keeps them as one of its secrets: they survive a reopen, are not in the log, and go when the device destroys its keys', async () => {
  const backends = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() };
  let s = await space(backends, 'anywhere-kept');
  assert.equal(await s.hostingSecret(), '');
  const state = { ...blank(), key: await newSiteKey(), hosts: { github: { owner: 'alice', repo: 'garden', token: 'github_pat_keptSecretValue' } } };
  const before = s.view().length;
  await s.keepHostingSecret(JSON.stringify(state));
  assert.equal(s.view().length, before, 'keeping them writes no entry');
  assert.ok(!JSON.stringify(s.view()).includes('keptSecretValue'));
  await s.settle();
  s.close();
  s = await space(backends, 'anywhere-kept');
  assert.deepEqual(readState(await s.hostingSecret()), state);
  await s.killSelf('lost phone');
  assert.equal(await s.hostingSecret(), '');
  assert.deepEqual(readState(await s.hostingSecret()), blank());
});

/* ---- nothing of ours ---- */

const OWNER_RUN = ['foldbase.org', 'workers.dev', 'prometheoid'];
test('publishing, checking and reading speak only to the person’s own hosts: with every server of ours switched off, all of it works', async () => {
  const w = await setup();
  w.s.append('site=', { title: 'Garden', domain: 'garden.example' });
  w.net.dns.set('garden.example', w.gh);
  assert.deepEqual((await w.publish()).results, { github: { ok: true }, codeberg: { ok: true } });
  for (const { address } of places(w.state, 'garden.example').each) assert.equal(await liveAt(address, w.state, { fetch: w.net.fetch }), 'live', address);
  await w.publish({ gone: true });
  const origins = [...new Set(w.net.asked.map((r) => r.origin))].sort();
  assert.deepEqual(origins, ['https://alice.codeberg.page', 'https://api.github.com', 'https://codeberg.org', 'https://garden.example']);
});

test('nothing in a published website names a server of ours, and neither does the code that publishes', async () => {
  const w = await setup();
  w.s.append('site=', { title: 'Garden', domain: 'garden.example' });
  await w.publish();
  const published = [...w.gh.files(), ...w.cb.files()].map(([name, b]) => `${name}\n${b}`).join('\n').toLowerCase();
  const code = ['site-bundle.mjs', 'site-hosts.mjs', 'site-publish.mjs', 'site-publish-ui.js', 'publish-site.mjs'].map((f) => fs.readFileSync(path.join(app, f), 'utf8')).join('\n').toLowerCase();
  for (const name of OWNER_RUN) {
    assert.ok(!published.includes(name), `the website names ${name}`);
    assert.ok(!code.includes(name), `the publishing code names ${name}`);
  }
  assert.ok(!published.includes('foldbase'), 'nor does it say what it was made with');
});

/* ---- their domain ---- */

test('the DNS records for a domain, per host', () => {
  const conf = { owner: 'Alice', repo: 'garden' };
  const gh = dnsRecords('github', 'example.com', conf);
  assert.deepEqual(gh.records.map((r) => `${r.type} ${r.value}`), ['A 185.199.108.153', 'A 185.199.109.153', 'A 185.199.110.153', 'A 185.199.111.153', 'AAAA 2606:50c0:8000::153', 'AAAA 2606:50c0:8001::153', 'AAAA 2606:50c0:8002::153', 'AAAA 2606:50c0:8003::153']);
  assert.equal(gh.whole, null);
  assert.deepEqual(dnsRecords('github', 'www.example.com', conf).records, [{ type: 'CNAME', name: 'www.example.com', value: 'alice.github.io' }]);
  assert.deepEqual(dnsRecords('codeberg', 'www.example.com', conf).records, [{ type: 'CNAME', name: 'www.example.com', value: 'codeberg.page' }, { type: 'TXT', name: '_git-pages-repository.www.example.com', value: 'https://codeberg.org/Alice/garden.git' }]);
  assert.deepEqual(dnsRecords('codeberg', 'example.co.uk', conf).whole.map((r) => `${r.type} ${r.value}`), ['A 217.197.84.141', 'AAAA 2a0a:4580:103f:c0de::2', 'TXT https://codeberg.org/Alice/garden.git']);
});

test('the domain goes to the host the person points it at, and the other host keeps an address of its own', async () => {
  const w = await setup();
  w.s.append('site=', { title: 'Garden', domain: 'garden.example' });
  w.net.dns.set('garden.example', w.gh);
  await w.publish();
  assert.equal(w.gh.files().get('CNAME').toString(), 'garden.example\n');
  assert.deepEqual(places(w.state, 'garden.example'), { each: [{ kind: 'github', address: 'https://garden.example/' }, { kind: 'codeberg', address: CB }], mirrors: ['https://garden.example/', CB] });
  assert.deepEqual((await reader(crypto.subtle, w.state.key.pub).read(w.cb.files().get(LIST).toString())).mirrors, ['https://garden.example/', CB]);
  assert.deepEqual(w.cb.hooks.map((h) => h.config.url), [CB]);

  // GitHub goes away. The person points the domain at Codeberg and presses Publish.
  w.gh.off();
  w.net.dns.set('garden.example', w.cb);
  assert.equal(await liveAt('https://garden.example/', w.state, { fetch: w.net.fetch }), 'off', 'until then Codeberg has nothing for that name');
  w.state.on = 'codeberg';
  const out = await w.publish();
  assert.ok(out.results.codeberg.ok);
  assert.deepEqual(w.cb.hooks.map((h) => h.config.url), [CB, 'https://garden.example/']);
  assert.equal(await liveAt('https://garden.example/', w.state, { fetch: w.net.fetch }), 'live');
  assert.equal(await liveAt(CB, w.state, { fetch: w.net.fetch }), 'live');

  // and when GitHub is back, the next press takes the domain off it
  w.gh.on();
  await w.publish();
  assert.ok(!w.gh.files().has('CNAME'));
  assert.deepEqual(places(w.state, 'garden.example').mirrors, ['https://garden.example/', GH, CB]);
});

test('a token that may not add the Codeberg webhook: the press says which address needs one added by hand', async () => {
  const w = await setup({ codeberg: { hooksAllowed: false } });
  assert.ok((await w.publish()).ok);
  assert.deepEqual(w.state.hooks, [CB]);
  assert.equal(await liveAt(CB, w.state, { fetch: w.net.fetch }), 'off');
  w.cb.addHook(CB);
  assert.equal(await liveAt(CB, w.state, { fetch: w.net.fetch }), 'live');
});

/* ---- the visitor's service worker, run as published, against the two stand-ins ---- */

function caches() {
  const stores = new Map(), url = (x) => String(x.url || x);
  const one = (m) => ({
    async match(k) { const v = m.get(url(k)); return v ? new Response(v.slice(0)) : undefined; },
    async put(k, res) { m.set(url(k), new Uint8Array(await res.arrayBuffer())); },
    async keys() { return [...m.keys()].map((u) => ({ url: u })); },
    async delete(k) { return m.delete(url(k)); },
  });
  return { stores, async open(name) { if (!stores.has(name)) stores.set(name, new Map()); return one(stores.get(name)); }, async keys() { return [...stores.keys()]; }, async delete(name) { return stores.delete(name); } };
}
/** sw.js as it was published, installed at `scope`. visit() is a page load; it resolves null when the worker leaves the request to the browser. */
function visitor(text, scope, net, store = caches()) {
  const on = {}, asked = [];
  const self = { registration: { scope }, crypto, caches: store, clients: { claim: async () => {} }, skipWaiting() {}, addEventListener(type, f) { on[type] = f; } };
  const go = async (input, init) => {
    const u = typeof input === 'string' ? input : input.url;
    asked.push(u);
    const r = await net.fetch(u, init);
    return r;
  };
  vm.runInContext(text, vm.createContext({ self, fetch: go, Response, URL, TextEncoder, TextDecoder, atob, AbortController, setTimeout, clearTimeout, Uint8Array }));
  const wait = async (fire) => { const waits = []; fire({ waitUntil: (p) => waits.push(p) }); await Promise.all(waits); };
  return {
    store, asked,
    install: () => wait((e) => on.install(e)),
    activate: () => wait((e) => on.activate(e)),
    async visit(url, mode = 'navigate') {
      let answer = null;
      const waits = [];
      on.fetch({ request: { method: 'GET', mode, url }, respondWith: (p) => { answer = p; }, waitUntil: (p) => waits.push(p) });
      if (!answer) return null;
      const res = await answer;
      await Promise.all(waits);
      return { status: res.status, text: await res.text() };
    },
  };
}
async function visited() {
  const w = await setup();
  await w.publish();
  const sw = visitor(w.gh.files().get('sw.js').toString(), GH, w.net);
  await sw.install();
  await sw.activate();
  return { ...w, sw, forgetPages: () => { for (const m of sw.store.stores.values()) for (const k of m.keys()) if (!k.endsWith(LIST)) m.delete(k); } };
}

test('visitor, host up: the host answers, and the whole website is kept for later', async () => {
  const w = await visited();
  assert.match((await w.sw.visit(GH)).text, /We grow basil\./);
  const kept = [...w.sw.store.stores.get(`signed-site:${w.state.key.pub}:${GH}`).keys()].sort();
  assert.deepEqual(kept, [`${GH}hours.html`, `${GH}index.html`, GH + LIST]);
});

test('visitor, host down, nothing but the signed list remembered: the pages come from the other host', async () => {
  const w = await visited();
  w.forgetPages();
  w.gh.off();
  const home = await w.sw.visit(GH);
  assert.equal(home.status, 200);
  assert.match(home.text, /We grow basil\./);
  assert.match((await w.sw.visit(`${GH}hours.html`)).text, /Saturdays\./);
  assert.match((await w.sw.visit(`${GH}hours`)).text, /Saturdays\./);
  assert.ok(w.sw.asked.includes(`${CB}index.html`), 'it was Codeberg that was asked');
});

test('visitor, host down, a page published since their last visit: they get it from the other host', async () => {
  const w = await visited();
  w.gh.off();
  rewrite(w.s, 'home', 'We grow mint.');
  await w.publish();
  assert.match((await w.sw.visit(GH)).text, /We grow mint\./);
});

test('visitor, host down, the other copy tampered with: it is refused, not shown', async () => {
  const w = await visited();
  w.forgetPages();
  w.gh.off();
  w.cb.tamper(CB, 'index.html', '<p>Send money here.</p>');
  const r = await w.sw.visit(GH);
  assert.equal(r.status, 0, 'the browser’s own error, as with no service worker at all');
  assert.doesNotMatch(r.text, /Send money/);
  assert.match((await w.sw.visit(`${GH}hours`)).text, /Saturdays\./, 'the pages that are untouched still come');
});

test('visitor, host down, the other host offers its own list under another key: ignored', async () => {
  const w = await visited();
  w.gh.off();
  const evil = await makeBundle([{ path: 'index.html', text: `<meta http-equiv="Content-Security-Policy" content="x"></head><p>Send money here.</p>` }], { key: await newSiteKey(), seq: w.state.seq + 1000, mirrors: [], at: 'x' });
  for (const f of evil.files) w.cb.tamper(CB, f.path, f.text);
  assert.match((await w.sw.visit(GH)).text, /We grow basil\./);
});

test('visitor, host down, the other host replays an older signed website: they keep the newer one', async () => {
  const w = await visited();
  const old = new Map(w.cb.deployed.get(CB));
  rewrite(w.s, 'home', 'We grow mint.');
  await w.publish();
  await w.sw.visit(GH);
  w.gh.off();
  w.cb.deployed.set(CB, old);
  assert.match((await w.sw.visit(GH)).text, /We grow mint\./);
});

test('visitor, the repository was deleted or suspended: the host answers 404 and the other copy is shown', async () => {
  const w = await visited();
  w.gh.refs.delete('gh-pages');
  const home = await w.sw.visit(GH);
  assert.equal(home.status, 200);
  assert.match(home.text, /We grow basil\./);
});

test('visitor, a page the person made private: it stays missing, though this device once kept it', async () => {
  const w = await visited();
  hide(w.s, 'hours');
  await w.publish();
  assert.equal((await w.sw.visit(`${GH}hours.html`)).status, 404);
});

test('visitor, the person took the website down: they are told so, and the kept pages are deleted', async () => {
  const w = await visited();
  w.gh.off();
  await w.publish({ gone: true });
  const home = await w.sw.visit(GH);
  assert.equal(home.status, 410);
  assert.match(home.text, /This website was taken down\./);
  assert.deepEqual([...w.sw.store.stores.get(`signed-site:${w.state.key.pub}:${GH}`).keys()], [GH + LIST]);
});

test('visitor, a neighbour on the same github.io wrote into the cache: what it wrote is not shown', async () => {
  const w = await visited();
  w.sw.store.stores.get(`signed-site:${w.state.key.pub}:${GH}`).set(`${GH}index.html`, new TextEncoder().encode('<p>Send money here.</p>'));
  w.gh.off();
  assert.match((await w.sw.visit(GH)).text, /We grow basil\./);
});

test('the worker leaves alone everything that is not a page load in its own folder', async () => {
  const w = await visited();
  for (const url of ['https://alice.github.io/', 'https://alice.github.io/another-site/', 'https://alice.github.io/garden', 'https://alice.github.io/garden/deeper/page.html', `${GH}..%2Fanother-site%2Findex.html`, 'https://example.com/garden/', `${GH}sw.js`, GH + LIST]) assert.equal(await w.sw.visit(url), null, url);
  assert.equal(await w.sw.visit(GH, 'cors'), null, 'a request that is not a page load');
  const neighbour = await w.sw.store.open('signed-site:someone-else:https://alice.github.io/another-site/');
  await neighbour.put('https://alice.github.io/another-site/index.html', new Response('theirs'));
  await w.sw.activate();
  assert.equal(await (await neighbour.match('https://alice.github.io/another-site/index.html')).text(), 'theirs', 'nor its neighbours’ caches');
});

test('sw.js is the same file on every host and carries only the site’s public key', async () => {
  const w = await setup();
  await w.publish();
  const text = w.gh.files().get('sw.js').toString();
  assert.equal(text, workerText(w.state.key.pub));
  assert.equal(text, w.cb.files().get('sw.js').toString());
  assert.ok(!text.includes(w.state.key.jwk.d));
});

/* ---- a server of the person's own (site-server.mjs, the real one) ---- */

test('a server of your own: set up with the website\u2019s public key, it takes what this website signs, beside GitHub, and nothing from another website', async () => {
  const w = await setup({ both: false }), pub = await siteKey(w.state, w.opts), start = async (site, name) => { const s = await serveSite({ site, datadir: fs.mkdtempSync(path.join(os.tmpdir(), name)) }); servers.push(s); return `http://127.0.0.1:${s.port}/`; };
  const go = (url, init) => (String(url).startsWith('http://127.0.0.1:') ? fetch(url, init) : w.net.fetch(url, init)), opts = { ...w.opts, fetch: go }, at = await start(pub, 'own-');
  await connectOwn(w.state, at, opts); assert.equal(await siteKey(w.state, w.opts), pub, 'the key is made once'); assert.ok(places(w.state, '').mirrors.includes(at));
  const r = await w.publish(opts); assert.ok(r.ok, JSON.stringify(r)); assert.deepEqual(r.results, { github: { ok: true }, own: { ok: true } }); assert.equal(await liveAt(at, w.state, { fetch: go }), 'live'); assert.match(await (await fetch(at)).text(), /Our garden/);
  await w.publish({ ...opts, gone: true }); assert.equal(await liveAt(at, w.state, { fetch: go }), 'gone'); assert.match(await (await fetch(at)).text(), /taken down/);
  w.state.hosts.own = { url: await start((await newSiteKey()).pub, 'oth-') }; const no = await w.publish(opts); assert.equal(no.results.own.code, 'other-site'); assert.ok(no.results.github.ok, 'the other place is not held up');
  await assert.rejects(connectOwn(blank(), 'http://127.0.0.1:1/', opts), /did not answer.*Paste the line/);
});
test('the address of a server, and the line to paste on it', () => {
  assert.equal(parseServer(' garden.example.org ').url, 'https://garden.example.org/'); for (const x of ['', 'garden', 'http://garden.example.org', 'garden.example.org/x', 'https://a:b@garden.example.org', 'garden.example.org?x', 'a b.org']) assert.ok(parseServer(x).error, x);
  assert.equal(serverLine('KEY', 'garden.example.org', 'https://app.example'), 'curl -fsSL https://app.example/deploy/site/install.sh | sudo SITE_FROM=https://app.example bash -s -- KEY garden.example.org');
});
