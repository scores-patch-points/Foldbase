// A file that is not on this device: opening it is asking for it, once. While it has not come the page says who was asked and what each answered, and when it arrives, or the answers change, the
// viewer is drawn again by itself. The page's own code (missingView, fetchHere, fileArrived) is cut out of index.html and run against stand-ins for the engine and the screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app = process.env.APP_DIR || new URL('..', import.meta.url).pathname;
const page = fs.readFileSync(app + '/index.html', 'utf8');
const a = page.indexOf('async function fetchHere('), b = page.indexOf('\n', page.indexOf('function fileArrived(', a) + 1);
const rest = page.indexOf('\n', page.indexOf('const sig=JSON.stringify(ENGINE.fileTrail', a));
assert.ok(a >= 0 && rest > a, 'the viewer code is no longer where this test looks');
const code = page.slice(a, rest + 1);

const asked = (said, where = 'relay.example') => ({ uri: `relay:https://${where}`, where, said });
function world({ trail, fetchResult = false, hasBytes = false } = {}) {
  const calls = [], timers = [], t = { have: false, wanted: true, asked: trail || [asked('has not been asked yet')] };
  const cx = {
    U: { view: 'h1' }, D: null, fold: () => 'folded', render: () => calls.push('render'), esc: (x) => String(x).replace(/</g, '&lt;'), ic: (n) => `[${n}]`, whereLine: () => '[where]',
    ENGINE: { blobs: { has: () => hasBytes }, fileTrail: () => ({ ...t, asked: t.asked }), fetchFile: async (h) => { calls.push(`fetch ${h}`); return fetchResult; } },
    setTimeout: (f) => timers.push(f), console,
  };
  vm.createContext(cx); vm.runInContext(code, cx);
  return { cx, calls, timers, set: (a2) => { t.asked = a2; } };
}
const head = '<head>';

test('1. opening a file that is not here asks for it, once however often the page is drawn, and says it is getting it', () => {
  const w = world();
  const html = w.cx.missingView('h1', { hash: 'h1' }, head);
  assert.match(html, /Getting it from your other devices/); assert.equal(w.timers.length, 1, 'one request is started');
  w.cx.missingView('h1', { hash: 'h1' }, head); w.cx.missingView('h1', { hash: 'h1' }, head);
  assert.equal(w.timers.length, 1, 'drawing it again does not ask again');
  assert.ok(!/Download it here/.test(html), 'there is no button to press first');
});

test('2. when no place has it the page names each place and what it said, says it will arrive by itself, and offers to try again', async () => {
  const w = world({ trail: [asked('does not have it', '127.0.0.1:8852'), { uri: 'x', where: 'devices connected directly', said: 'none is connected right now' }] });
  w.cx.missingView('h1', { hash: 'h1' }, head); await w.timers[0]();   // the request ran and found nothing
  const html = w.cx.missingView('h1', { hash: 'h1' }, head);
  assert.match(html, /127\.0\.0\.1:8852: does not have it/); assert.match(html, /devices connected directly: none is connected right now/);
  assert.match(html, /appear here by itself/); assert.match(html, /open Foldbase there/); assert.match(html, /Try again now/);
  assert.ok(!/no place has given it yet/.test(html + w.cx.U.msg), 'no bare sentence in place of the answers');
  assert.equal(w.cx.U.fetching, null);
});

test('3. a place that failed says why; text from a place cannot become page markup', async () => {
  const w = world({ trail: [asked('it answered with error 502'), asked('<img src=x onerror=alert(1)>', 'evil.example')] });
  w.cx.missingView('h1', { hash: 'h1' }, head); await w.timers[0]();
  const html = w.cx.missingView('h1', { hash: 'h1' }, head);
  assert.match(html, /relay\.example: it answered with error 502/); assert.ok(!html.includes('<img src=x'), 'what a place said is shown as text');
});

test('4. a device with nowhere to ask says so, instead of waiting for ever', async () => {
  const w = world({ trail: [] }); const html = w.cx.missingView('h1', { hash: 'h1' }, head);
  assert.match(html, /not connected to any place/); assert.ok(!/Getting it/.test(html));
});

test('5. the viewer is drawn again when the file arrives, or when what the places say changes, and not otherwise', () => {
  const w = world(); w.cx.missingView('h1', { hash: 'h1' }, head); w.calls.length = 0;
  w.cx.fileArrived(); assert.deepEqual(w.calls, ['render'], 'what the places say is new to this page: drawn once');
  w.cx.fileArrived(); w.cx.fileArrived(); assert.deepEqual(w.calls, ['render'], 'the same answers: nothing to redraw');
  w.set([asked('does not have it')]); w.cx.fileArrived(); assert.deepEqual(w.calls, ['render', 'render'], 'an answer changed');
  w.cx.U.view = 'other'; w.set([asked('it answered with error 500')]); w.cx.fileArrived(); assert.equal(w.calls.length, 2, 'not looking at that file: leave the screen alone');
  const arrived = world({ hasBytes: true }); arrived.cx.missingView('h1', { hash: 'h1' }, head); arrived.cx.U.msg = 'It could not be downloaded yet.'; arrived.calls.length = 0; arrived.cx.fileArrived();
  assert.deepEqual(arrived.calls, ['render']); assert.equal(arrived.cx.U.missing, null, 'and it is no longer waited for');
  assert.equal(arrived.cx.U.msg, '', 'the message of an earlier failed try is not left under the file that is now here');
});

test('6. "Keep a copy here" and the like still work: fetchHere says it is working, then says plainly if it could not yet', async () => {
  const w = world({ fetchResult: false }); await w.cx.fetchHere('h1');
  assert.deepEqual(w.calls, ['render', 'fetch h1', 'render']); assert.equal(w.cx.U.msg, 'It could not be downloaded yet.'); assert.equal(w.cx.U.fetching, null);
  const ok = world({ fetchResult: true }); await ok.cx.fetchHere('h1'); assert.equal(ok.cx.U.msg, '');
});
