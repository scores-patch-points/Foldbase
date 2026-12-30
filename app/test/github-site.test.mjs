// setup/github-site.mjs against a GitHub of this computer's own (github-pages-standin.mjs): a person's website onto their own GitHub Pages.
// What has to hold: nothing of theirs is ever overwritten without their word, the key goes to GitHub and nowhere else, a run that stops anywhere can be
// run again, and each way it can go wrong comes back as a kind a screen can be chosen by. The upload itself is site-publish.mjs's, tested with it.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { startGithubPages, standInFor } from './github-pages-standin.mjs';
import * as G from '../setup/github-site.mjs';
import { approve } from '../publish-site.mjs';
import { blank, readState } from '../site-publish.mjs';

let gh;
beforeEach(async () => { gh = await startGithubPages(); gh.state.auto = true; });
afterEach(async () => { await gh.close(); });

const who = { owns: () => true };   // a space of one person: every entry in these logs is the owner's
/** a space's log with these pages made public: [[id, title, words]] */
function space(pages = [['d1', 'Garden notes', 'We grow basil.']]) {
  const log = [];
  let n = 0;
  const add = (op, body) => { log.push({ id: `e${++n}`, op, body }); };
  for (const [id, title, words] of pages) {
    add('doc+', { id });
    add('site-page=', approve(log, { id, kind: 'doc', title, blocks: [{ t: 'p', x: words }] }, who));
  }
  return log;
}
/** what a device keeps, and how: saved as text and read back, as the engine does it */
function device() {
  let text = '';
  return {
    state: blank(), saves: 0,
    save: async function (state) { text = JSON.stringify(state); this.saves++; },
    kept: () => readState(text),
    reopen() { this.state = readState(text); return this; },
  };
}
const quick = () => Promise.resolve();
const run = (key, dev, more = {}) => G.putOnline({ key, state: dev.state, save: (s) => dev.save(s), entries: space(), who, judge: async (texts) => texts.map(() => []), fetcher: gh.fetch, sleep: quick, ...more });
const refused = (kind) => (e) => e instanceof G.Refused && e.kind === kind;
const failure = (p) => p.then(() => null, (e) => e);
const writes = () => gh.state.requests.filter((r) => r.method !== 'GET');
const visit = async (path) => { const r = await gh.fetch(`https://${path}`); return { status: r.status, text: await r.text() }; };

/* ---- the plain way ---- */

test('a new account: a place is made, the pages go in, it is switched on, and the address answers with them', async () => {
  gh.person('ana');
  const key = gh.key('ana'), dev = device(), steps = [];
  const out = await run(key, dev, { onStep: (s) => steps.push(s) });
  assert.deepEqual(steps, ['account', 'place', 'pages', 'on']);
  assert.deepEqual(out, { login: 'ana', address: 'https://ana.github.io/website/', hadSite: false });
  assert.deepEqual(gh.names('ana'), ['website']);
  assert.deepEqual(gh.info('ana', 'website').pages.source, { branch: 'gh-pages', path: '/' });
  assert.deepEqual(await G.waitLive({ state: dev.state, address: out.address, fetcher: gh.fetch, sleep: quick }), { live: true });
  assert.ok((await visit('ana.github.io/website/')).text.includes('We grow basil.'));
});

test('what it leaves behind is an ordinary connection, the same one the Publish button uses', async () => {
  gh.person('ana');
  const key = gh.key('ana'), dev = device();
  await run(key, dev);
  const kept = dev.kept();
  assert.deepEqual(kept.hosts, { github: { owner: 'ana', repo: 'website', token: key, auto: true } });
  assert.equal(kept.on, 'github');
  assert.ok(kept.key && kept.last && !kept.making);
});

test('it is not called live until the address answers with these pages', async () => {
  gh.person('ana'); gh.state.auto = false;
  const dev = device(), out = await run(gh.key('ana'), dev);
  let waited = 0;
  const done = await G.waitLive({ state: dev.state, address: out.address, fetcher: gh.fetch, sleep: async () => { if (++waited === 4) gh.build(); } });
  assert.deepEqual(done, { live: true });
  assert.equal(waited, 4);
});

test('a page that answers with something else is not live, however well it answers', async () => {
  gh.person('ana'); gh.state.auto = false;
  const dev = device(), out = await run(gh.key('ana'), dev);
  let t = 0;
  const elsewhere = async (url, init) => (String(url).startsWith('https://ana.github.io/') ? new Response('<h1>Parked</h1>') : gh.fetch(url, init));
  assert.deepEqual(await G.waitLive({ state: dev.state, address: out.address, fetcher: elsewhere, sleep: quick, now: () => (t += 1000), forMs: 9000 }), { live: false, why: 'slow' });
});

test('what goes out is what was made public and nothing else', async () => {
  gh.person('ana');
  const log = space();
  log.push({ id: 'x1', op: 'doc+', body: { id: 'd9', title: 'PRIVATE7f3a diary' } }, { id: 'x2', op: 'blk+', body: { doc: 'd9', id: 'b9', t: 'p', x: 'PRIVATE7f3a the door code' } });
  await run(gh.key('ana'), device(), { entries: log });
  assert.ok(!gh.everything('ana', 'website').includes('PRIVATE7f3a'));
  assert.deepEqual(Object.keys(gh.files('ana', 'website')).sort(), ['.nojekyll', 'index.html', 'signed-site.json', 'sw.js']);
});

test('the public history carries no name and no email of theirs', async () => {
  gh.person('ana', { email: 'ana.realname@example.test' });
  await run(gh.key('ana'), device());
  const all = gh.everything('ana', 'website');
  assert.ok(!all.includes('realname'));
  assert.ok(all.includes('website@example.invalid'));
});

/* ---- what is already theirs ---- */

test('a website already at name.github.io is not touched, and they are told it was seen', async () => {
  gh.person('ben');
  const blog = gh.place('ben', 'ben.github.io', { 'index.html': 'ten years of my blog' }, { online: true });
  const before = JSON.stringify([...blog.refs, ...blog.objects, blog.pages]);
  const out = await run(gh.key('ben'), device());
  assert.equal(out.hadSite, true);
  assert.equal(out.address, 'https://ben.github.io/website/');
  assert.equal(JSON.stringify([...blog.refs, ...blog.objects, blog.pages]), before);
  assert.equal(writes().filter((r) => r.path.toLowerCase().startsWith('/repos/ben/ben.github.io')).length, 0);
  assert.equal((await visit('ben.github.io/')).text, 'ten years of my blog');
});

test('name.github.io is never the place, even empty, even free: it is their whole address', async () => {
  assert.ok(!G.NAMES.some((n) => n.includes('github.io')));
  gh.person('ana');
  gh.place('ana', 'ana.github.io');
  const out = await run(gh.key('ana'), device());
  assert.equal(out.address, 'https://ana.github.io/website/');
  assert.equal(gh.info('ana', 'ana.github.io').refs.size, 0);
});

test('something of theirs that happens to be called website is passed over, whatever is in it', async () => {
  gh.person('ana');
  gh.place('ana', 'website', { 'app.py': 'work' });
  gh.place('ana', 'website-2', { 'thesis.tex': 'private work' }, { private: true });
  gh.place('ana', 'website-3', { 'index.html': 'a site made by hand' }, { branch: 'gh-pages' });
  gh.place('ana', 'website-4', { '.nojekyll': '' });
  const out = await run(gh.key('ana'), device());
  assert.equal(out.address, 'https://ana.github.io/website-5/');
  assert.deepEqual(gh.files('ana', 'website', 'main'), { 'app.py': 'work' });
  assert.equal(gh.files('ana', 'website'), null);
  assert.deepEqual(gh.files('ana', 'website-3'), { 'index.html': 'a site made by hand' });
  assert.equal(gh.files('ana', 'website-4'), null, 'even one holding only the file an upload from here begins with: this device did not make it');
});

test('an empty place of theirs with a name it would have used is not taken without being asked', async () => {
  gh.person('ana');
  gh.place('ana', 'website');
  const out = await run(gh.key('ana'), device());
  assert.equal(out.address, 'https://ana.github.io/website-2/');
  assert.equal(gh.info('ana', 'website').refs.size, 0);
});

test('every name taken is said, not worked around', async () => {
  gh.person('ana');
  for (const name of G.NAMES) gh.place('ana', name, { x: 'theirs' });
  await assert.rejects(run(gh.key('ana'), device()), refused('nowhere'));
  assert.equal(writes().length, 0);
});

test('the name going while we ask for it: the next one is used', async () => {
  gh.person('ana');
  let once = false;
  gh.state.before = async (method, path, body) => {
    if (!once && method === 'POST' && path === '/user/repos' && body.name === 'website') { once = true; gh.place('ana', 'website', { 'index.html': 'made a second ago, elsewhere' }); }
  };
  const out = await run(gh.key('ana'), device());
  assert.equal(out.address, 'https://ana.github.io/website-2/');
  assert.deepEqual(gh.files('ana', 'website', 'main'), { 'index.html': 'made a second ago, elsewhere' });
});

test('there is no call that deletes a place', async () => {
  gh.person('ana');
  const dev = device();
  await run(gh.key('ana'), dev);
  await run(gh.key('ana'), dev);
  assert.equal(gh.state.requests.filter((r) => r.method === 'DELETE').length, 0);
});

/* ---- a website made here before ---- */

test('the same device, with a new key after the old one ran out, carries on in the same place', async () => {
  gh.person('ana');
  const first = gh.key('ana'), dev = device();
  await run(first, dev);
  gh.revoke(first);
  await assert.rejects(run(first, dev), refused('key'));
  const second = gh.key('ana', { covers: 'some', only: ['website'] });
  const out = await run(second, dev, { entries: space([['d1', 'Garden notes', 'Now with mint.']]) });
  assert.equal(out.address, 'https://ana.github.io/website/');
  assert.deepEqual(gh.names('ana'), ['website']);
  assert.equal(dev.kept().hosts.github.token, second);
  assert.ok((await visit('ana.github.io/website/')).text.includes('Now with mint.'));
});

test('a key for somebody else’s account does not move the website there', async () => {
  gh.person('ana'); gh.person('work');
  const dev = device();
  await run(gh.key('ana'), dev);
  const e = await failure(run(gh.key('work'), dev));
  assert.equal(e.kind, 'account');
  assert.equal(e.name, 'ana');
  assert.deepEqual(gh.names('work'), []);
  assert.equal(dev.kept().hosts.github.owner, 'ana');
});

test('another device finds a website made here and asks, before anything is written', async () => {
  gh.person('ana');
  await run(gh.key('ana'), device());
  const before = writes().length, phone = device();
  const e = await failure(run(gh.key('ana'), phone, { entries: space([['d1', 'Choir', 'We sing.']]) }));
  assert.equal(e.kind, 'which');
  assert.equal(e.name, 'website');
  assert.equal(writes().length, before);
  assert.ok((await visit('ana.github.io/website/')).text.includes('We grow basil.'));
});

test('“yes, that one” puts this device’s pages there', async () => {
  gh.person('ana');
  await run(gh.key('ana'), device());
  const phone = device();
  const out = await run(gh.key('ana'), phone, { use: 'website', entries: space([['d1', 'Garden notes', 'From the phone.']]) });
  assert.equal(out.address, 'https://ana.github.io/website/');
  assert.deepEqual(gh.names('ana'), ['website']);
  assert.ok((await visit('ana.github.io/website/')).text.includes('From the phone.'));
});

test('“no, make another” leaves it as it is and makes a second website', async () => {
  gh.person('ana');
  await run(gh.key('ana'), device());
  const before = JSON.stringify(gh.files('ana', 'website'));
  const out = await run(gh.key('ana'), device(), { fresh: true, entries: space([['d1', 'Choir', 'We sing.']]) });
  assert.equal(out.address, 'https://ana.github.io/website-2/');
  assert.equal(JSON.stringify(gh.files('ana', 'website')), before);
  assert.ok((await visit('ana.github.io/website-2/')).text.includes('We sing.'));
});

test('“yes, that one” is good only for a website made here: a name alone takes nothing', async () => {
  gh.person('ana');
  gh.place('ana', 'shop', { 'index.html': 'my shop' }, { branch: 'gh-pages' });
  await assert.rejects(run(gh.key('ana'), device(), { use: 'shop' }), refused('taken'));
  assert.deepEqual(gh.files('ana', 'shop'), { 'index.html': 'my shop' });
});

/* ---- ways it goes wrong ---- */

test('a key GitHub does not know: nothing is kept and nothing is written', async () => {
  gh.person('ana');
  const dev = device();
  await assert.rejects(run(`github_pat_${'0'.repeat(40)}`, dev), refused('key'));
  assert.equal(dev.saves, 0);
  assert.equal(writes().length, 0);
});

test('they did not choose All: denied at the first step, with the name a place could be made under', async () => {
  gh.person('ana');
  const e = await failure(run(gh.key('ana', { covers: 'public' }), device()));
  assert.equal(e.kind, 'denied');
  assert.equal(e.step, 'place');
  assert.equal(e.name, 'website');
  assert.deepEqual(gh.names('ana'), []);
});

test('an email that is not confirmed yet: denied, and the same key works once it is', async () => {
  gh.person('ana', { verified: false });
  const key = gh.key('ana'), dev = device();
  await assert.rejects(run(key, dev), refused('denied'));
  gh.verify('ana');
  assert.equal((await run(key, dev)).address, 'https://ana.github.io/website/');
});

test('a key that may not put files in: denied at that step, and not left looking connected', async () => {
  gh.person('ana');
  const dev = device();
  const e = await failure(run(gh.key('ana', { may: { administration: true, contents: false, pages: true } }), dev));
  assert.equal(e.kind, 'denied');
  assert.equal(e.step, 'pages');
  assert.deepEqual(dev.kept().hosts, {});
});

test('a key that may not switch a site on: denied at that step, and not left looking connected', async () => {
  gh.person('ana');
  const dev = device();
  const e = await failure(run(gh.key('ana', { may: { administration: true, contents: true, pages: false } }), dev));
  assert.equal(e.kind, 'denied');
  assert.equal(e.step, 'on');
  assert.deepEqual(dev.kept().hosts, {});
  assert.equal(dev.kept().making.name, 'website', 'but the place is remembered');
});

test('too many requests is busy, not a problem with the key', async () => {
  gh.person('ana');
  gh.state.rateLimited = true;
  await assert.rejects(run(gh.key('ana'), device()), refused('busy'));
});

test('no connection is offline, and the browser’s own words for it are not passed on', async () => {
  const key = `github_pat_${'0'.repeat(40)}`;
  const e = await failure(run(key, device(), { fetcher: () => { throw new TypeError(`fetch failed with ${key}`); } }));
  assert.equal(e.kind, 'offline');
  assert.ok(!JSON.stringify([e.message, e.said, e.stack]).includes(key));
});

test('GitHub having a bad minute is down', async () => {
  await assert.rejects(run(`github_pat_${'0'.repeat(40)}`, device(), { fetcher: async () => new Response('{}', { status: 502 }) }), refused('down'));
});

test('nothing public: nothing is asked of GitHub at all', async () => {
  gh.person('ana');
  await assert.rejects(run(gh.key('ana'), device(), { entries: [] }), refused('nothing'));
  assert.equal(gh.state.requests.length, 0);
});

test('GitHub failing to build the site is told apart from GitHub being slow', async () => {
  gh.person('ana');
  gh.state.auto = false; gh.state.failBuild = true;
  const dev = device(), out = await run(gh.key('ana'), dev);
  gh.build();
  assert.deepEqual(await G.waitLive({ state: dev.state, address: out.address, fetcher: gh.fetch, sleep: quick }), { live: false, why: 'failed' });
  let t = 0;
  gh.state.failBuild = false;
  gh.info('ana', 'website').pages.status = 'building';
  assert.deepEqual(await G.waitLive({ state: dev.state, address: out.address, fetcher: gh.fetch, sleep: quick, now: () => (t += 1000), forMs: 9000 }), { live: false, why: 'slow' });
});

test('after GitHub failed to build it, trying again puts the pages in afresh, which is what sets GitHub building again', async () => {
  gh.person('ana');
  gh.state.failBuild = true;
  const key = gh.key('ana'), dev = device();
  await run(key, dev);
  assert.equal(gh.info('ana', 'website').pages.status, 'errored');
  gh.state.failBuild = false;
  const head = gh.info('ana', 'website').refs.get('gh-pages');
  const out = await run(key, dev);
  assert.notEqual(gh.info('ana', 'website').refs.get('gh-pages'), head);
  assert.deepEqual(await G.waitLive({ state: dev.state, address: out.address, fetcher: gh.fetch, sleep: quick }), { live: true });
});

test('waiting can be called off', async () => {
  gh.person('ana'); gh.state.auto = false;
  const dev = device(), out = await run(gh.key('ana'), dev);
  let n = 0;
  assert.deepEqual(await G.waitLive({ state: dev.state, address: out.address, fetcher: gh.fetch, sleep: quick, stopped: () => ++n > 2 }), { live: false, why: 'stopped' });
});

/* ---- stopping part way ---- */

for (const [when, hits] of [
  ['just after the place is made', (m, p) => m === 'PUT' && p.includes('/contents/')],
  ['after the first file', (m, p) => m === 'POST' && p.endsWith('/git/trees')],
  ['before the pages are named as the website', (m, p) => m === 'POST' && p.endsWith('/git/refs')],
  ['before it is switched on', (m, p) => m === 'POST' && p.endsWith('/pages')],
]) {
  test(`the connection dropping ${when}: after the app is opened again, trying again finishes in the same place`, async () => {
    gh.person('ana');
    const key = gh.key('ana'), dev = device();
    let dropped = false;
    const fetcher = (url, init) => {
      if (!dropped && hits(init.method, new URL(url).pathname)) { dropped = true; throw new TypeError('gone'); }
      return gh.fetch(url, init);
    };
    const e = await failure(run(key, dev, { fetcher }));
    assert.ok(e instanceof G.Refused && ['offline', 'down'].includes(e.kind), String(e && e.kind));
    assert.equal(dev.kept().making.name, 'website', 'the place was remembered before anything was written into it');
    assert.deepEqual(dev.kept().hosts, {}, 'and it is not left looking connected');
    const out = await run(key, dev.reopen());
    assert.deepEqual(gh.names('ana'), ['website']);
    assert.deepEqual(await G.waitLive({ state: dev.state, address: out.address, fetcher: gh.fetch, sleep: quick }), { live: true });
  });
}

// a dropped connection throws, and what catches it can tidy up. A closed tab runs nothing at all: what was last kept is what they come back to.
for (const [when, hits] of [
  ['while the pages are going in', (m, p) => m === 'POST' && p.endsWith('/git/trees')],
  ['while it is being switched on', (m, p) => m === 'POST' && p.endsWith('/pages')],
]) {
  test(`the page being closed ${when}: it does not come back looking connected, and finishes with the key it had`, async () => {
    gh.person('ana');
    const key = gh.key('ana'), dev = device();
    let reached;
    const there = new Promise((r) => { reached = r; });
    run(key, dev, { fetcher: (url, init) => {
      if (hits(init.method, new URL(url).pathname)) { reached(); return new Promise(() => {}); }
      return gh.fetch(url, init);
    } });
    await there;
    const found = dev.kept();
    assert.deepEqual(found.hosts, {}, 'not connected: it is not on yet');
    assert.equal(found.making.name, 'website');
    assert.equal(found.making.token, key, 'the key to finish with is kept');
    const back = device();
    await back.save(found);
    back.reopen();
    const out = await run(back.state.making.token, back);
    assert.deepEqual(gh.names('ana'), ['website']);
    assert.deepEqual(await G.waitLive({ state: back.state, address: out.address, fetcher: gh.fetch, sleep: quick }), { live: true });
    assert.equal(back.kept().hosts.github.auto, true);
    assert.ok(!back.kept().making, 'and nothing of the half-done run is left');
  });
}

test('a key kept for finishing with is dropped once GitHub no longer knows it, so it is not tried for ever', async () => {
  gh.person('ana');
  const key = gh.key('ana'), dev = device();
  dev.state.making = { name: 'website', id: 1, token: key };
  await dev.save(dev.state);
  gh.revoke(key);
  await assert.rejects(run(key, dev), refused('key'));
  assert.equal(dev.kept().making.token, undefined);
  assert.equal(dev.kept().making.name, 'website', 'where it was going is still remembered');
});

test('a key that was refused part way is not kept: only a run that was cut off leaves one behind', async () => {
  gh.person('ana');
  const dev = device();
  await assert.rejects(run(gh.key('ana', { may: { administration: true, contents: true, pages: false } }), dev), refused('denied'));
  assert.equal(dev.kept().making.name, 'website');
  assert.ok(!JSON.stringify(dev.kept()).includes('github_pat_'));
});

/* ---- the person makes the place themselves ---- */

test('when the key may not make places, one press of theirs on GitHub is enough', async () => {
  gh.person('ana'); gh.state.mayCreate = false;
  const key = gh.key('ana'), dev = device();
  const e = await failure(run(key, dev));
  assert.equal(e.kind, 'denied');
  await assert.rejects(run(key, dev, { own: e.name }), refused('waiting'));
  gh.place('ana', e.name);
  assert.equal((await run(key, dev, { own: e.name })).address, 'https://ana.github.io/website/');
});

test('a key that covers only the one place they made for it', async () => {
  gh.person('eve');
  gh.place('eve', 'website');
  gh.place('eve', 'work', { 'secret.txt': 'work' }, { private: true });
  await run(gh.key('eve', { covers: 'some', only: ['website'] }), device(), { own: 'website' });
  assert.deepEqual(gh.files('eve', 'work', 'main'), { 'secret.txt': 'work' });
  assert.equal(writes().filter((r) => !r.path.startsWith('/repos/eve/website/')).length, 0);
});

test('naming a place that already has things in it does not give them up', async () => {
  gh.person('ana');
  gh.place('ana', 'website', { 'index.html': 'my shop' });
  await assert.rejects(run(gh.key('ana'), device(), { own: 'website' }), refused('taken'));
  assert.deepEqual(gh.files('ana', 'website', 'main'), { 'index.html': 'my shop' });
  assert.equal(writes().length, 0);
});

test('nor does one they made private', async () => {
  gh.person('ana');
  gh.place('ana', 'website', null, { private: true });
  await assert.rejects(run(gh.key('ana'), device(), { own: 'website' }), refused('taken'));
});

/* ---- where the key goes ---- */

test('the key goes to api.github.com in one header and nowhere else: not to the website, not in a file, a name or an address', async () => {
  gh.person('ana');
  const key = gh.key('ana'), seen = [], dev = device();
  const fetcher = (url, init = {}) => { seen.push({ url: String(url), init }); return gh.fetch(url, init); };
  const out = await run(key, dev, { fetcher });
  await G.waitLive({ state: dev.state, address: out.address, fetcher, sleep: quick });
  assert.ok(seen.length > 10);
  assert.ok(seen.some((s) => s.url.startsWith('https://ana.github.io/')), 'the website itself was read');
  for (const { url, init } of seen) {
    const api = url.startsWith('https://api.github.com/');
    assert.ok(api || url.startsWith('https://ana.github.io/website/'), url);
    assert.equal(init.headers?.Authorization, api ? `Bearer ${key}` : undefined, url);
    assert.ok(!url.includes(key));
    assert.ok(!String(init.body || '').includes(key));
  }
  assert.ok(!gh.everything('ana', 'website').includes(key));
  assert.ok(!JSON.stringify(out).includes(key));
});

test('a public page that holds the key itself is refused before anything is sent', async () => {
  gh.person('ana');
  const key = gh.key('ana');
  await assert.rejects(run(key, device(), { entries: space([['d1', 'Notes', `my code is ${key}`]]) }), refused('leak'));
  assert.equal(gh.state.requests.length, 0);
});

test('a path that is not GitHub’s is never asked with the key on it', async () => {
  const api = G.client('k', () => { throw new Error('should not be reached'); });
  await assert.rejects(api('GET', '//evil.example/x'), { message: 'not a path on GitHub' });
  await assert.rejects(api('GET', 'https://evil.example/x'), { message: 'not a path on GitHub' });
});

/* ---- what the person pastes, and the pages they are sent to ---- */

test('the key is found in what was pasted, and only a key that is limited to chosen permissions', () => {
  const k = `github_pat_${'A'.repeat(22)}_${'b'.repeat(59)}`;
  assert.equal(G.readKey(k), k);
  assert.equal(G.readKey(`  ${k}\n`), k);
  assert.equal(G.readKey(`here it is: ${k}`), k);
  for (const no of ['', 'hello', 'github_pat_', 'github_pat_short', `ghp_${'x'.repeat(36)}`, 'https://github.com/settings', null, undefined]) assert.equal(G.readKey(no), null, String(no));
});

test('the approval page is GitHub’s own, with the name, the time and only the three permissions filled in', () => {
  const u = new URL(G.keyPage('3f2a'));
  assert.equal(u.origin + u.pathname, 'https://github.com/settings/personal-access-tokens/new');
  assert.deepEqual(Object.fromEntries(u.searchParams), { name: 'Foldbase website 3f2a', description: 'Lets Foldbase put your website online and keep it up to date.', expires_in: String(G.KEY_DAYS), administration: 'write', contents: 'write', pages: 'write' });
  assert.ok(u.searchParams.get('name').length <= 40);
  assert.equal(G.signupPage, 'https://github.com/signup');
  assert.equal(G.newPlacePage('website'), 'https://github.com/new?name=website&visibility=public');
});

test('the stand-in answers for GitHub’s addresses and nobody else’s', () => {
  assert.equal(standInFor('http://127.0.0.1:9', 'https://api.github.com/user'), 'http://127.0.0.1:9/api/user');
  assert.equal(standInFor('http://127.0.0.1:9', 'https://ana.github.io/website/x?t=1'), 'http://127.0.0.1:9/_pages/ana/website/x?t=1');
  for (const no of ['https://codeberg.org/x', 'https://github.io.evil.example/', 'http://ana.github.io/', 'https://foldbase.org/']) assert.equal(standInFor('http://127.0.0.1:9', no), null, no);
});

/* ---- the words ---- */

test('no screen shows anybody the words repo, branch, token, commit or DNS; what GitHub itself said stays behind Details', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(new URL('../site-online-ui.js', import.meta.url), 'utf8'), { window, esc: String, ic: () => '', URL });
  /** what is on the screen before anything is unfolded: tags out, and of a closed <details> only its summary */
  const shown = (html) => {
    let open = '', from = 0;
    for (let at; (at = html.indexOf('<details', from)) >= 0;) {
      open += html.slice(from, html.indexOf('</summary>', at));
      from = html.indexOf('</details>', at);
    }
    let text = '', tag = false;
    for (const c of open + html.slice(from)) { if (c === '<') tag = true; else if (c === '>') tag = false; else if (!tag) text += c; }
    return text.toLowerCase();
  };
  const screens = Object.entries(window.siteOnline.screens);
  assert.ok(screens.length >= 20);
  for (const [name, draw] of screens) {
    const words = shown(draw());
    assert.ok(words.length > 10, name);
    for (const w of ['repo', 'branch', 'token', 'commit', 'dns']) assert.ok(!words.includes(w), `${name} says “${w}”`);
  }
});
