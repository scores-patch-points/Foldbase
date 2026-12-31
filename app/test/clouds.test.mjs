// The cloud accounts under the person's name (clouds.mjs), and a Google sign-in that lasts in a browser (gmail-read.mjs renew, google-ui.js, gdrive-ui.js, engine.mjs), against
// a stand-in on this computer. Nothing here reaches Google.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { cloudsOf, cloudsHtml, stateOf } from '../clouds.mjs';
import * as G from '../gmail-read.mjs';
import * as D from '../gdrive.mjs';
import { sameAddress } from '../google-login.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { startStandin, consent } from './google-standin.mjs';

const CLIENT = '1234-abc.apps.googleusercontent.com', SECRET = 'the-secret', HERE = 'http://127.0.0.1:8899/google-callback.html';
const google = await startStandin({ secret: SECRET }); after(() => google.close());
const at = G.endpoints(google.url), read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
const cells = JSON.parse(read('../vendor/pharos/cells.json'));
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

test('each cloud account says how it stands; relays and devices are not cloud accounts', () => {
  const routes = [{ uri: 'relay:https://x', ok: true }, { uri: 'gmail:1', ok: true }, { uri: 'gdrive:' + CLIENT, ok: false, signedOut: true }, { uri: 'outlook:a', ok: false, error: 'late' }, { uri: 'jmap:b', ok: null }, { uri: 'webrtc:', ok: true }, { uri: 'constructor:x', ok: true }];
  const say = (l) => l.map((c) => [c.name, c.tone, c.say]);
  assert.deepEqual(say(cloudsOf(routes)), [['Google', 'ok', 'In sync'], ['Google Drive', 'bad', 'Signed out'], ['Microsoft 365', 'warn', 'Not reached'], ['Fastmail', 'wait', 'Connecting']]);
  assert.deepEqual(say(cloudsOf(routes.slice(1, 2), { pending: 3 })), [['Google', 'busy', 'Sending']]);
  assert.equal(cloudsOf([{ uri: 'jmap:b', ok: null }], { isOut: () => true })[0].say, 'Signed out', 'what the page knows before the engine has tried');
  assert.equal(stateOf({ ok: false, pending: 5 }).tone, 'warn', 'one that is not reached is not said to be sending');
});

test('Google has an icon whichever way it is here: keeping a copy, for Mail only, or not yet', () => {
  const g = (routes, o) => cloudsOf(routes, o).filter((c) => c.kind === 'gmail').map((c) => [c.uri, c.name, c.tone, c.say]);
  assert.deepEqual(g([{ uri: 'gmail:1', ok: true }], { mail: {}, offer: true }), [['gmail:1', 'Google', 'ok', 'In sync']], 'one icon, for the copy');
  assert.deepEqual(g([], { mail: { out: false }, offer: true }), [['mail', 'Gmail', 'ok', 'Mail connected']], 'and it is not said to be in sync');
  assert.deepEqual(g([], { mail: { out: true } }), [['mail', 'Gmail', 'bad', 'Signed out']]);
  assert.deepEqual(g([], { offer: true }), [['connect', 'Google', 'none', 'Not connected']]); assert.deepEqual(g([], {}), []);
});

test('the colour is never the only sign, and an address in a route cannot become markup', () => {
  const html = cloudsHtml(cloudsOf([{ uri: 'gmail:1', ok: true }, { uri: 'webdav:https://h/"><script>', ok: false, signedOut: true }]), esc);
  assert.ok(html.includes('aria-label="Google: In sync"') && html.includes('title="Web folder: Signed out"')); assert.equal(html.split('<i ').length, 2, 'only the one that needs the person is marked');
  assert.ok(!html.includes('<script>')); assert.equal(cloudsHtml([], esc), '');
});

/** the popup: opened empty in the tap, then sent on to Google, whose answer comes back as the callback page hands it on */
function popup() {
  const p = { win: {}, first: '' }; p.open = (u) => { p.first = u; return p.win; }; p.listen = (take) => { p.take = take; return () => {}; };
  p.answer = async () => { while (!p.win.location) await new Promise((r) => setTimeout(r, 2)); p.take('#' + new URL(await consent(p.win.location)).search.slice(1)); }; return p;
}
async function held() {
  const p = popup(), go = G.signInWeb({ clientId: CLIENT, clientSecret: SECRET, at, redirect: HERE, open: p.open, listen: p.listen });
  await p.answer(); return { clientId: CLIENT, clientSecret: SECRET, refresh: (await go.done).refresh };
}

test('with the person\'s own key a browser\'s sign-in lasts: a code with PKCE, and a new hour with nobody asked', async () => {
  const p = popup(), go = G.signInWeb({ clientId: CLIENT, clientSecret: SECRET, at, redirect: HERE, open: p.open, listen: p.listen });
  assert.equal(p.first, 'about:blank', 'the window opens in the tap itself'); await p.answer();
  const q = new URL(p.win.location).searchParams; assert.equal(q.get('response_type'), 'code'); assert.equal(q.get('access_type'), 'offline'); assert.equal(q.get('code_challenge_method'), 'S256'); assert.equal(q.get('client_secret'), null, 'the secret is in no address');
  const got = await go.done; assert.ok(got.token && got.refresh && got.until > Date.now());
  const hold = { clientId: CLIENT, clientSecret: SECRET, refresh: got.refresh }, next = await G.renew(hold, { at });
  assert.ok(next.token && next.token !== got.token && !('refresh' in next));
  await assert.rejects(G.renew({ ...hold, refresh: 'ended' }, { at }), (e) => e.code === 'signed-out');
  await assert.rejects(G.renew(hold, { at, fetcher: async () => { throw new TypeError('no line'); } }), (e) => e.code !== 'signed-out', 'no line is not signed out');
  await assert.rejects(G.renew(hold, { at, fetcher: async () => new Response('{}', { status: 503 }) }), (e) => e.code !== 'signed-out');
});

test('the callback page hands on the code of a sign-in this page began, and only that', () => {
  const script = /<script>([\s\S]*?)<\/script>/.exec(read('../google-callback.html'))[1];   // regex-ok: our own source
  const run = (search) => { const did = []; vm.runInNewContext(script, { location: { hash: '', search, pathname: '/x', origin: 'http://h' }, history: { replaceState() {} }, window: { opener: { postMessage: (m, to) => did.push([to, m.hash]) }, close() {} } }); return did; };
  assert.deepEqual(run('?state=web-1&code=c'), [['http://h', '#state=web-1&code=c']]); assert.deepEqual(run('?state=other&code=c'), []);
});

/** google-ui.js and gdrive-ui.js as a browser has them, signed in with `g` (and Drive with `d`) */
function page({ g, d = null, fetcher = null }) {
  const kept = new Map(), asked = { n: 0 };
  const ENGINE = { google: () => g, driveHold: () => d, routeList: () => [] }, GMAIL = { token: null, until: 0 };
  const EODB_GMAIL = { ...G, renew: (h, o) => { asked.n++; return G.renew(h, { ...o, ...(fetcher ? { fetcher } : {}) }); } };
  const ctx = { ENGINE, GMAIL, EODB_GMAIL, EODB_GDRIVE: D, EODB_GOOGLE: { sameAddress }, sessionStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) }, localStorage: { getItem: () => null }, gmailAt: () => at, setInterval() {}, setTimeout, URLSearchParams, console, fetch };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(`${read('../google-ui.js')}\n${read('../gdrive-ui.js')}`, ctx); return { ctx, kept, asked, GMAIL };
}

test('a page opened again is still signed in: the hour is renewed from what the Foldbase keeps, once for all who ask', async () => {
  const hold = await held(), { ctx, asked, GMAIL } = page({ g: { address: 'me@example.org', oauth: true, hold } });
  const [a, b] = await Promise.all([ctx.EODB_GOOGLE_TOKEN('me@example.org'), ctx.EODB_GOOGLE_TOKEN('me@example.org')]);
  assert.ok(a && a === b); assert.equal(asked.n, 1); assert.equal(GMAIL.token, a, 'Mail has it too');
  assert.equal(await ctx.EODB_GOOGLE_TOKEN('someone@example.org'), '', 'never for another address');
});

test('one Google has ended is asked about once and then is signed out; a line that failed is not', async () => {
  const gone = page({ g: { address: 'me@example.org', oauth: true, hold: { clientId: CLIENT, clientSecret: SECRET, refresh: 'ended' } } });
  assert.equal(await gone.ctx.EODB_GOOGLE_TOKEN('me@example.org'), ''); assert.equal(await gone.ctx.EODB_GOOGLE_TOKEN('me@example.org'), ''); assert.equal(gone.asked.n, 1);
  const cut = page({ g: { address: 'me@example.org', oauth: true, hold: await held() }, fetcher: async () => { throw new TypeError('no line'); } });
  await assert.rejects(cut.ctx.EODB_GOOGLE_TOKEN('me@example.org'), /no line/);   // regex-ok: our own words
  const none = page({ g: { address: 'me@example.org', oauth: true } }); assert.equal(await none.ctx.EODB_GOOGLE_TOKEN('me@example.org'), '', 'with no key it ends with the hour, as before'); assert.equal(none.asked.n, 0);
});

test('Drive lasts by its own sign-in, or by the whole Google one where that is the same Google app', async () => {
  const hold = await held(), other = '999-x.apps.googleusercontent.com';
  const own = page({ g: null, d: { client: CLIENT, ...hold } }); assert.ok(await own.ctx.EODB_DRIVE_TOKEN(CLIENT)); assert.ok(D.savedToken(CLIENT)); D.forgetToken(CLIENT);
  const full = page({ g: { address: 'me@example.org', oauth: true, hold } }); assert.ok(await full.ctx.EODB_DRIVE_TOKEN(CLIENT)); D.forgetToken(CLIENT);
  assert.equal(await full.ctx.EODB_DRIVE_TOKEN(other), null, 'another Google app has another folder');
});

test('what makes a sign-in last is kept with the Foldbase\'s own secrets, goes on sign-out, and is in nothing that is sent', async () => {
  const backend = B.memoryBackend(), blobBackend = B.memoryBackend(), hold = { clientId: CLIENT, clientSecret: 'sec-ret-1', refresh: 'ref-resh-1' }, o = { name: 'held', backend, blobBackend, cells, autosync: false };
  let E = await openSpace(o); await E.setDriveHold({ client: CLIENT, ...hold });
  E.addLocalRoute = async () => {};   // the mailbox itself is not dialled here
  await E.setGoogle({ id: 'a'.repeat(16), address: 'me@example.org', oauth: true, hold });
  assert.ok(!JSON.stringify(E.view()).includes('ref-resh-1')); await E.settle(); E.close();
  E = await openSpace(o);
  assert.deepEqual(E.google().hold, hold); assert.equal(E.driveHold().refresh, 'ref-resh-1');
  await E.setDriveHold(null); await E.dropGoogle(); assert.equal(E.driveHold(), null); assert.equal(E.google(), null); E.close();
});
