// What a person is told about their password and their sign-in has to be what happens: the page's own code, run against stand-ins, and a stale way back against the real engine and relay.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as CM from '../logins.mjs';
import * as R from '../keys/ins-figure/recovery.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i + 1); assert.ok(i >= 0 && j > i, `index.html no longer has ${a}`); return page.slice(i, j); };
const storage = (m = new Map()) => ({ m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } });
const GUARD = cut('const OWN_GUARDS=', '\nconst automationsRunHere');

/* ---- the lock switches ---- */
const guards = (local, space) => { const forgot = [], ctx = vm.createContext({ localStorage: local, window: { EODB_STAY: { forget: (n) => forgot.push(n) } }, openingSpace: () => space, render() {}, forageRoutes() {} }); vm.runInContext(GUARD + '\n' + cut('function setGuard(', '\n'), ctx); return { run: (c) => vm.runInContext(c, ctx), forgot }; };
test('a lock switch is one Foldbase\'s own; what an older version set for all of them holds until each sets its own', () => {
  const local = storage(), ana = guards(local, 'Ana'), ben = guards(local, 'Ben');
  local.setItem('eodb-askpw', 'on'); local.setItem('eodb-lock', 'on');
  assert.ok(ana.run("guard('askpw')") && ben.run("guard('askpw')"));
  ben.run("setGuard('askpw',false)");
  assert.equal(ben.run("guard('askpw')"), false); assert.equal(ana.run("guard('askpw')"), true, 'Ben turning it off leaves Ana asked'); assert.equal(ben.run("guard('askpw','Ana')"), true);
  ana.run("setGuard('lock',true)"); assert.deepEqual(ana.forgot, ['Ana']);
  ana.run("setGuard('private',true)"); assert.ok(ben.run("guard('private')"), 'what is about the browser stays the browser\'s');
});

test('in a frame the switches read are those of the Foldbase in it, before it is open too', () => {
  const ctx = vm.createContext({ window: {}, FRAMED: 'Ana', currentSpace: () => 'Ben' }); vm.runInContext(cut('const openingSpace=', '\n') + '\n;window.of=openingSpace', ctx); assert.equal(ctx.window.of(), 'Ana');
});

/* ---- switching ---- */
function windowOf({ on = {}, frames = [], mode = 'passphrase' } = {}) {
  const local = storage(new Map(Object.entries(on))), log = [], engine = (m) => ({ ENGINE: { report: () => ({ keymode: m }) } });
  const frame = (n) => ({ style: {}, contentWindow: engine(mode), remove: () => log.push('closed ' + n) });
  const window = { ...engine(mode), __SPACE: 'Ana', EODB_AT: { show: (n) => log.push('address ' + n) } };
  const ctx = vm.createContext({ window, localStorage: local, FRAMED: null, openingSpace: () => 'Ana', EODB_AT: window.EODB_AT, location: { pathname: '/', search: '' }, history: { replaceState: (_a, _b, u) => log.push('goes to ' + u) }, closeM() {}, pickSpace: (n) => log.push('picked ' + n), lockSoon: (then) => { if (then) then(); log.push('locked'); },
    document: { createElement: () => frame('new'), body: { appendChild() {} } } });
  vm.runInContext(GUARD + '\n' + cut('const ACCOUNTS=new Map()', '\nfunction closeAccountFrame('), ctx);
  ctx.made = frames.map((n) => [n, frame(n)]); vm.runInContext('for(const [n,f] of made)ACCOUNTS.set(n,f)', ctx);
  return { log, run: (c) => vm.runInContext(c, ctx) };
}
test('asked for every time means after switching away too: the one left is locked, and the address names the one gone to', () => {
  const on = windowOf({ on: { 'eodb-askpw:Ana': 'on' } }); on.run("showAccount('Ben')"); assert.deepEqual(on.log, ['picked Ben', 'address Ben', 'locked']);
  const off = windowOf(); off.run("showAccount('Ben')"); assert.ok(!off.log.includes('locked'), 'control: off, it stays open');
  const none = windowOf({ on: { 'eodb-askpw': 'on' }, mode: 'device' }); none.run("showAccount('Ben')"); assert.ok(!none.log.includes('locked'), 'with no password there is nothing to lock');
  const framed = windowOf({ on: { 'eodb-askpw:Ben': 'on' }, frames: ['Ben'] }); framed.run("showAccount('Ana')"); assert.ok(framed.log.includes('closed Ben'));
  const invited = windowOf({ on: { 'eodb-askpw:Ana': 'on' } }); invited.run("openAccountFrame('Us','#join=abc',true)"); assert.deepEqual(invited.log, ['goes to /#join=abc', 'locked'], 'an invitation is not lost by the lock');
});

/* ---- stepping away ---- */
function room({ lock = true, video = false, audio = false, voice = null, active = null, rec = null, frames = [] } = {}) {
  let now = 1e12, tick; const heard = {}, said = [];
  const window = { addEventListener: (k, f) => { heard[k] = f; } };
  const ctx = vm.createContext({ window, WeakSet, Promise, Date: { now: () => now }, guard: () => lock, canLock: () => true, REC: rec, VOICE_AUDIO: voice, lockNow: () => said.push('locked'), setInterval: (f) => { tick = f; }, setTimeout: () => 0, ENGINE: { settle: async () => said.push('saved') }, EODB_VAULT: { settled: async () => {} }, accountsHost: () => ctx.host, confirm: () => true,
    document: { hidden: false, activeElement: active, hasFocus: () => true, addEventListener() {}, querySelectorAll: (q) => (q === 'iframe.account' ? frames : (video && q.includes('video')) || (audio && q.includes('audio')) ? [{ paused: false, ended: false }] : []) } });
  ctx.host = ctx; vm.runInContext(cut('let awayAt=0;', '/** from the unlock screen'), ctx);
  return { said, heard, ctx, at: async (min) => { now += min * 60000; tick(); await new Promise((r) => setImmediate(r)); }, later: (min) => { now += min * 60000; } };
}
test('"Lock when I step away" locks a page left in view, and not one in use', async () => {
  const a = room(); await a.at(4); assert.deepEqual(a.said, []); a.heard.keydown(); await a.at(4); assert.deepEqual(a.said, [], 'a key starts the five minutes again'); await a.at(2); assert.deepEqual(a.said, ['saved', 'locked']);
  const first = room(); await first.at(0); first.later(6); first.heard.pointerdown(); await new Promise((r) => setImmediate(r)); assert.deepEqual(first.said, ['saved', 'locked'], 'the first touch after that long is not somebody having been here');
  for (const o of [{ lock: false }, { video: true }, { audio: true }, { voice: { paused: false } }, { rec: {} }, { frames: [{ contentWindow: { inUse: () => true } }] }, { active: { tagName: 'IFRAME', className: 'page', contentDocument: null } }]) { const r = room(o); await r.at(9); await r.at(9); assert.deepEqual(r.said, [], JSON.stringify(Object.keys(o))); }
  const idle = room({ frames: [{ contentWindow: { inUse: () => false } }, { contentWindow: null }] }); await idle.at(9); await idle.at(9); assert.ok(idle.said.includes('locked'), 'control: a Foldbase open in it that nobody uses does not keep it open');
});

/* ---- the first screen ---- */
test('the first screen does not say the password is not kept when it is, and what the person ticks there is what happens', () => {
  assert.ok(!cut('function setScreenNote(', '\n').includes('never stored')); assert.ok(cut('function askPassphrase(', '\n/* ---- linking devices').includes('id="bask"'));
  const local = storage(), kept = []; const ctx = vm.createContext({ localStorage: local, window: { EODB_STAY: { keep: (s) => kept.push(s) } }, openingSpace: () => 'Ana', sealsAway: () => false });
  vm.runInContext(GUARD + '\n' + cut('function staysSignedIn(', '\nconst wrongPassword'), ctx); const run = (c) => vm.runInContext(c, ctx);
  run("unlocked('Ana','pw',true)"); assert.deepEqual(kept, []); assert.equal(local.getItem('eodb-askpw:Ana'), 'on');
  run("unlocked('Ana','pw',false)"); assert.deepEqual(kept, ['Ana']);
  run("unlocked('Ana','pw')"); assert.equal(local.getItem('eodb-askpw:Ana'), 'off', 'a passkey says nothing about it');
});
test('a passkey whose Foldbases cannot be read, or whose chooser is closed, is not taken for a first visit', async () => {
  const open = async (kept, pick = null) => { const ctx = vm.createContext({ klBox: async () => ({}), EODB_KEYLOGIN: { openSpaces: async () => kept }, spaceIdOf: (l) => l, askPick: async () => pick, usePasted: () => true, alert() {} }); vm.runInContext(cut('async function klOpen(', '\n/* keep this space under'), ctx); return ctx.klOpen('s'); };
  const two = [{ link: 'a' }, { link: 'b' }];
  assert.equal(await open({ entries: [], locked: 1 }), 'locked'); assert.equal(await open({ entries: two, locked: 0 }), 'cancelled');
  assert.equal(await open({ entries: [], locked: 0 }), 'none', 'control: truly nothing there'); assert.equal(await open({ entries: two, locked: 0 }, '0'), 'opened');
  const finish = cut('const finish=async(secret,how)=>{', 'pb.onclick=');
  for (const [answer, yes, made] of [['locked', true, 0], ['cancelled', true, 0], ['none', true, 1], ['none', false, 0]]) { const got = []; await new Function('klOpen', 'err', 'named', 'resolve', 'KL_LOCKED', 'confirm', 'doorRelay', finish + ';return finish')(async () => answer, () => {}, () => {}, (x) => got.push(x), 'm', () => yes, () => null)('s', 'passkey'); assert.equal(got.length, made, `${answer} ${yes}`); }
  assert.ok(!cut('pb.onclick=', 'rb.onclick=').includes('passkeyCreate'), 'opening only looks for a passkey: it never makes one');
});
test('a new Foldbase is not given a name another one\'s data is kept under', () => {
  for (const [typed, ok] of [['Work-meta', false], ['Work:x', false], ['Work 2', true], ['Old:one', true]]) {
    const said = [], went = [], ctx = vm.createContext({ document: { getElementById: () => ({ value: typed }) }, listSpaces: () => ['Work', 'Old:one'], currentSpace: () => 'Work', localStorage: storage(), switchSpace: (n) => went.push(n), alert: (t) => said.push(t) });
    vm.runInContext(cut('function spaceCreate(', '\n'), ctx); ctx.spaceCreate(); assert.deepEqual([said.length, went.length], ok ? [0, 1] : [1, 0], typed);
  }
});

/* ---- signing in at another service ---- */
test('a sign-in at another service is finished from the answer left for it, and only by the Foldbase that began it', async () => {
  const ask = async (url) => ({ ok: true, json: async () => (url === 'https://t' ? { access_token: 'TOKEN' } : {}) }), pend = { forId: 'custom:x', label: 'x', url: 'https://me', state: 's1', verifier: 'v', clientId: 'c', spec: { token: 'https://t' } };
  const start = (answer) => { const s = storage(); CM.writeConnection(s, 'oauth', pend); s.setItem(CM.ANSWER, JSON.stringify(answer)); return s; };
  const a = start({ code: 'k', state: 's1' }); assert.equal(await CM.finishSignIn(a, { fetcher: ask }), 'Connected.'); assert.equal(CM.readConnection(a, 'custom:x').access_token, 'TOKEN'); assert.ok(CM.readConnection(a, 'custom:x').ok); assert.equal(a.getItem(CM.ANSWER), null); assert.equal(CM.readConnection(a, 'oauth'), null);
  const b = start({ code: 'k', state: 'other' }); assert.match(await CM.finishSignIn(b, { fetcher: ask }), /not the one/); assert.equal(CM.listConnections(b).length, 0);
  assert.match(await CM.finishSignIn(start({ error: 'denied' })), /denied/);
  const other = storage(); other.setItem(CM.ANSWER, '{"code":"k"}'); assert.equal(await CM.finishSignIn(other), null); assert.ok(other.getItem(CM.ANSWER), 'left for the one it is for');
  const callback = fs.readFileSync(new URL('../oauth-callback.html', import.meta.url), 'utf8'); assert.ok(callback.includes(`'${CM.ANSWER}'`)); assert.ok(!callback.includes('clientSecret'));
});

test('a sign-in begun in a Foldbase open in a frame comes back to that one, in the whole window', async () => {
  const log = [], host = { pickSpace: (n) => log.push('picked ' + n), location: {} }, own = { href: 'https://f/?framed=Ben' };
  const ctx = vm.createContext({ URL, UNSAVED: false, U: {}, render() {}, localStorage: storage(), location: own, openingSpace: () => 'Ben', accountsHost: () => host, EODB_VAULT: { settled: async () => {} }, connFields: () => ({ label: 'x', authorize: 'https://a', tokenUrl: 'https://t', client_id: 'c' }), CM: { ...CM, pkceCheck: async () => ({ verifier: 'v', challenge: 'c' }) } });
  vm.runInContext(cut('async function connOAuth(', '\n/* back from a service'), ctx); await ctx.connOAuth('custom');
  assert.equal(ctx.U.connmsg, undefined); assert.deepEqual(log, ['picked Ben']); assert.match(host.location.href, /^https:\/\/a/); assert.equal(own.href, 'https://f/?framed=Ben');
});

/* ---- copies kept under a password ---- */
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const opened = [], relays = []; after(async () => { for (const s of opened) try { s.close(); } catch (e) { /* closed */ } for (const r of relays) await r.close(); });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...x }); opened.push(s); return s; };
const memory = () => { const m = new Map(); return { m, list: async () => [...m.keys()], get: async (n) => m.get(n), putNew: async (n, b) => { m.set(n, b); } }; };
async function kept() {
  const r = await startRelay({ port: 0 }); relays.push(r); const routes = [`relay:${r.url}`], maker = await open(); maker.append('ws+', { id: 'w1', name: 'F' });
  const box = memory(), lock = await R.lockOf('a long password', { iterations: 1000 }), old = await maker.ownLink({ routes, refreshable: true });
  await R.saveEntry(box, { link: old, label: 'mine' }, lock); await maker.rememberKept({ place: 'jmap:h', lock, label: 'mine', role: 'Administrator', again: true }); await maker.settle(); await maker.syncOnce();
  return { routes, maker, box, old, lock };
}
/** the page's own turnCheck, with this mailbox behind the place */
const turn = async (maker, routes, box, down = false) => { const ctx = vm.createContext({ window: { ENGINE: maker }, ENGINE: maker, DEFAULT_ROUTES: routes, EODB_RECOVERY: R, EODB_KEYLOGIN: {}, U: {}, console: { warn() {} }, setInterval() {}, keepRelay: () => routes[0].slice(6), keptThere: async () => false, routePlaces: () => { if (down) throw new Error('signed out'); return [{ name: 'mail', carrier: box }]; } }); vm.runInContext(cut('async function turnCheck(', '\nsetInterval(turnCheck'), ctx); await ctx.turnCheck(); };
test('a copy kept under a password in a place of this Foldbase is written again when the key changes, with the password not kept', async () => {
  const { routes, maker, box, old, lock } = await kept(); assert.ok(!JSON.stringify(lock).includes('a long password'));
  let asked = 0; await maker.lookAtKept(async () => { asked++; return false; }); assert.equal(asked, 0, 'a copy kept in a place is not looked for in a relay\u2019s box');
  assert.notEqual((await maker.rotationState()).held, 'saved-link', 'it does not hold the automatic change back');
  await maker.rotateKeys(); await turn(maker, routes, box, true);
  assert.equal((await maker.rotationState()).copyOld, true, 'signed out there: the person is told'); assert.equal(box.m.size, 1);
  await turn(maker, routes, box); assert.equal((await maker.rotationState()).copyOld, false); assert.equal(box.m.size, 2);
  await turn(maker, routes, box); assert.equal(box.m.size, 2, 'and only once');
  await maker.rotateKeys(); await turn(maker, routes, box, true); await maker.ownLink({ routes }); assert.equal((await maker.rotationState()).copyOld, false, 'another copy was saved since: the person is not told');
  await turn(maker, routes, box, true); assert.equal(box.m.size, 2); await turn(maker, routes, box); assert.equal(box.m.size, 3, 'but this one is still written when its place answers'); assert.equal((await maker.rotationState()).refresh.length, 0);
  const found = await R.openAll(box, 'a long password'); assert.equal(found.entries.length, 3, 'the same password opens it'); assert.ok(found.entries.some((e) => e.link !== old));
  assert.equal((await R.openAll(box, 'another password')).entries.length, 0);
  await maker.addRoute('jmap:h').catch(() => {}); await maker.removeRoute('jmap:h'); await turn(maker, routes, box); assert.equal(box.m.size, 3, 'a place taken off is not written to again');
});
test('a way back from before a change of key is refused, not opened as if it were current', async () => {
  const { routes, maker, old } = await kept(); await maker.rotateKeys(); await maker.settle(); await maker.syncOnce();
  const stale = async (link, known = null) => { const e = await open({ join: link }), shown = [], local = storage(); const ctx = vm.createContext({ ENGINE: e, localStorage: local, bootScreen: (h) => shown.push(h), ic: () => '' }); vm.runInContext(cut('async function staleWayIn(', '\nasync function afterOpen'), ctx); return { was: await ctx.staleWayIn('Ana', known), shown: shown.join(), drop: local.getItem('eodb-drop') }; };
  const s = await stale(old); assert.equal(s.was, true); assert.match(s.shown, /out of date/); assert.equal(s.drop, '["Ana"]', 'what it brought goes');
  assert.equal((await stale(old, { name: 'Ana' })).drop, null, 'but nothing that was here before');
  assert.equal((await stale(await maker.ownLink({ routes, refreshable: true }))).was, false, 'control: a current one opens');
  assert.ok(cut('ENGINE=await B.open(sp?', '\n').includes('staleWayIn(sp,known)'));
});
