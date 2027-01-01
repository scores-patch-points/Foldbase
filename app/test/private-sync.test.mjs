// The private area on two devices of one person. What is attacked: it reaching anything but the other device. A relay stands where introductions are left and every request made by the page is written down;
// a place named in the log, in a link or by another device is refused. The browser's peer connection is stood in for (rtc-standin.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { install, wire } from './rtc-standin.mjs';
import * as P from '../private-area.mjs';
import { openSpace } from '../engine.mjs';
import { unreachableHere } from '../route-policy.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), stops = []; after(async () => { for (const s of stops.reverse()) try { await s(); } catch { /* closed */ } });
const FAST = { pollMs: 30, listenMs: 60, listenFirstMs: 20, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] }, FIRST = 'Blue Kettle on the 9th', SECOND = 'thirty geese cross my roof', THIRD = 'a lamp left on in the barn';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), stop = (a) => { stops.push(() => a.close()); return a; }, names = (a) => a.view().filter((e) => e.op === 'dm-in+').map((e) => e.body.x);
const store = () => ({ space: 'Work', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, iterations: 1000, rtc: FAST, autosync: false }), say = (a, x) => a.append('dm-in+', { id: 'm' + x.length, pair: 'p1', x });
const until = async (what, areas, label, ms = 15000) => { for (const t = Date.now(); !what();) { if (Date.now() - t > ms) assert.fail(`did not happen: ${label}`); for (const a of areas) { await a.settle(); await a.sync().catch(() => {}); } await sleep(30); } };
async function two(extra = {}) {
  const one = { ...store(), ...extra }, A = stop(await P.make({ ...one, first: FIRST, second: SECOND })); say(A, 'meet at the old mill'); await A.settle();
  const shown = await A.addDevice('Phone'), other = { ...store(), ...extra }; let said; const back = new Promise((r) => { said = r; }); const coming = P.join({ ...other, first: FIRST, second: THIRD, code: shown.code, shown: said, tries: 40 }); coming.catch(() => {});
  await shown.reply(await back); let N = null, bad = null; coming.then((x) => { N = x; }, (e) => { bad = e; }); while (!N && !bad) { await A.sync().catch(() => {}); await sleep(30); } if (bad) throw bad; stop(N); return { A, N, one, other, code: shown.code };
}
/** every request the page makes, and a relay that answers only one-time drops */
function watched() { const asked = [], drops = new Map(), was = globalThis.fetch; globalThis.fetch = async (url, o = {}) => { const u = new URL(String(url && url.url || url)), m = o.method || 'GET'; const body = o.body ? Buffer.from(o.body) : null; asked.push({ m, path: u.pathname, host: u.host, body }); if (!u.pathname.includes('/pair/')) return new Response('', { status: 500 }); if (m === 'PUT' || m === 'POST') { drops.set(u.pathname, body); return new Response('', { status: 201 }); } const b = drops.get(u.pathname); drops.delete(u.pathname); return b ? new Response(b) : new Response('', { status: 404 }); }; stops.push(() => { globalThis.fetch = was; }); return { asked, drops, done: () => { globalThis.fetch = was; } }; }

test('it goes from one device straight to another and back, and no request is made to anybody', async () => {
  const w = watched(); try {
    const { A, N, code } = await two(); await until(() => names(N).includes('meet at the old mill'), [A, N], 'what was there arrives'); const f = crypto.getRandomValues(new Uint8Array(3000)), p = await A.putFile(f); A.append('mail+', { id: 'e1', box: 'in', subj: 'x', part: await A.putSealed(new TextEncoder().encode('the words')), att: [{ name: 'a', part: p }], blobs: [p.h] }); const mail = () => N.view().find((e) => e.op === 'mail+'); await until(mail, [A, N], 'an email arrives'); assert.equal(new TextDecoder().decode(await N.readSealed(mail().body.part)), 'the words'); assert.deepEqual([...await N.readFile(mail().body.att[0].part)], [...f], 'with what is attached');
    say(N, 'bring the map too'); await until(() => names(A).includes('bring the map too'), [N, A], 'and what the other writes comes back');
    assert.deepEqual(w.asked, [], 'nothing was asked of any server'); assert.ok(!code.includes('relay')); assert.ok(!wire.some((x) => x.includes('old mill')), 'sealed on the way'); assert.equal(A.devices().length, 1); assert.equal(A.devices()[0].here, true);
  } finally { w.done(); }
});
test('apart and back again, a relay passes only the sealed note to connect', async () => {
  const w = watched(); try {
    const introduce = () => ['https://meet.example.org'], { A, N, one, other } = await two({ introduce }); await until(() => names(N).length === 1 && A.devices().length === 1, [A, N], 'together'); A.close(); N.close(); await sleep(50); w.asked.length = 0;
    const A2 = stop(await P.unlock({ ...one, second: SECOND })), N2 = stop(await P.unlock({ ...other, second: THIRD })); say(A2, 'the mill is shut, come to the bridge'); await until(() => names(N2).some((x) => x.includes('bridge')), [A2, N2], 'they find each other', 8000);
    assert.ok(w.asked.length > 0, 'the relay was used to meet'); assert.ok(w.asked.every((x) => x.path.includes('/pair/')), JSON.stringify([...new Set(w.asked.map((x) => x.path))])); for (const x of w.asked) if (x.body) for (const t of ['mill', 'bridge', 'candidate', 'sdp']) assert.equal(x.body.includes(t), false);
  } finally { w.done(); }
});
test('a place named in the log or anywhere else is never used, and nobody else gets in', async () => {
  const w = watched(); try {
    for (const u of ['relay:https://r.example.org', 'http:https://r.example.org', 'mailbox:https://m.example.org', 'gdrive:x', 'nostrbox:wss://n.example.org', 'others:people:ana', 'others:devices', 'lora:https://g.example.org', 'file:by-hand', 'direct:tcp://10.0.0.1:1', 'webrtc:other', 'later:kind']) assert.match(unreachableHere(u, { directOnly: true }) || '', /^Direct only:/, u); assert.equal(unreachableHere('webrtc:peers', { directOnly: true }), null); assert.equal(unreachableHere('relay:https://r.example.org', {}), null);
    const s = stop(await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, rtc: FAST, reach: { directOnly: true } })); s.append('dm-in+', { id: 'a', pair: 'p', x: 'kept here' }); await s.settle(); s.announceRoute('relay:https://r.example.org'); await s.share({ routes: ['relay:https://r.example.org'] }).catch(() => {}); await s.syncOnce().catch(() => {}); assert.deepEqual(w.asked, [], 'even told to by the engine itself');
    await assert.rejects(P.join({ ...store(), first: FIRST, second: FIRST, code: 'x' }), { code: 'SAME' }); await assert.rejects(P.join({ ...store(), first: FIRST, second: THIRD, code: 'nonsense' }), { code: 'CODE' });
  } finally { w.done(); }
});
test('a device taken off gets nothing after that', async () => {
  const { A, N } = await two(); await until(() => names(N).length === 1 && A.devices().length === 1, [A, N], 'together'); await A.removeDevice(A.devices()[0].pub); say(A, 'after you were taken off it'); for (let i = 0; i < 12; i++) { await A.settle(); await A.sync().catch(() => {}); await N.sync().catch(() => {}); await sleep(30); }
  assert.ok(!names(N).some((x) => x.includes('taken off'))); assert.equal(A.devices().length, 0);
});
