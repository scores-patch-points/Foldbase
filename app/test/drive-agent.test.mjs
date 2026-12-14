// drive-agent.cjs: driving the Drive page to write sealed files there, with the parts that make it robust held
// separately from the UI itself: the commit record goes last, nothing is trashed before its replacement is
// confirmed, a step is retried with backoff, and the local model may only choose among the controls the page shows.
// What would show it wrong: an index uploaded before its parts, a file trashed after a failed pack, a click on
// something the model made up, or a batch that "succeeds" without Drive confirming it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeAgent } = require('../../desktop/drive-agent.cjs');

function fakeDrive({ findFails = {}, toast = (said) => said, candidates = [{ i: 1, role: 'button', text: 'New' }, { i: 2, role: 'menuitem', text: 'File upload' }] } = {}) {
  const log = [], seen = {};
  let armed = false, said = '1 upload complete';
  return {
    log,
    async go(url) { log.push(['go', url]); },
    async find(text) { log.push(['find', text]); const n = seen[text] = (seen[text] || 0) + 1; return n <= (findFails[text] || 0) ? null : { x: 1, y: 1, text }; },
    async click(at) { log.push(['click', at.text]); },
    async armChooser() { armed = true; },
    async setFiles(file) { log.push(['setFiles', file]); const ok = armed; armed = false; if (ok) said = '1 upload complete'; return ok; },
    async toast() { return toast(said); },
    async candidates() { return candidates; },
    async boxOf(i) { const c = candidates.find((x) => x.i === i) || {}; return { x: i, y: i, text: c.text || '', aria: c.aria || '', role: c.role || '' }; },
    async selectByName(n) { log.push(['select', n]); said = '1 item moved to trash'; },
  };
}

test('a batch: every part first, the index LAST, and nothing is a batch until Drive confirms each upload', async () => {
  const d = fakeDrive(), journal = [];
  const agent = makeAgent({ driver: d, journal: (x) => journal.push(x), toastMs: 300 });
  const out = await agent.commitBatch({ parts: ['seg-1', 'seg-2'], index: 'batch-1.idx' });
  assert.deepEqual(out, { parts: 2, index: 'batch-1.idx' });
  const uploaded = d.log.filter((x) => x[0] === 'setFiles').map((x) => x[1]);
  assert.deepEqual(uploaded, ['seg-1', 'seg-2', 'batch-1.idx'], 'the commit record is written last');
  assert.ok(journal.every((x) => x.ok), 'every step succeeded');
});

test('a rewrite: the new pack is confirmed first; only then are old files trashed; a failed pack trashes nothing', async () => {
  const d = fakeDrive(), agent = makeAgent({ driver: d, toastMs: 300 });
  const out = await agent.rewrite({ pack: 'pack-new', drop: ['old-1', 'old-2'] });
  assert.deepEqual(out, { pack: 'pack-new', trashed: ['old-1', 'old-2'] });
  const order = d.log.filter((x) => x[0] === 'setFiles' || x[0] === 'select').map((x) => x[1]);
  assert.equal(order[0], 'pack-new');
  assert.deepEqual(order.slice(1), ['old-1', 'old-2']);

  const bad = fakeDrive({ toast: () => 'upload failed' });
  const agent2 = makeAgent({ driver: bad, attempts: 2, backoffMs: 1, toastMs: 300 });
  await assert.rejects(agent2.rewrite({ pack: 'pack-new', drop: ['old-1'] }), /upload/);
  assert.deepEqual(bad.log.filter((x) => x[0] === 'select'), [], 'nothing is trashed when the replacement was not confirmed');
});

test('a step that is not there yet is retried, and the retry is what makes it work', async () => {
  const d = fakeDrive({ findFails: { New: 1 } });
  const agent = makeAgent({ driver: d, attempts: 3, backoffMs: 1, toastMs: 300 });
  await agent.upload('f1');
  assert.equal(d.log.filter((x) => x[0] === 'click' && x[1] === 'New').length, 1, 'found on the second look, clicked once');
});

test('when the plain finders see nothing, the local model may choose among the controls the page shows - and only those', async () => {
  let asked = null;
  const smart = { ask: async (model, prompt) => { asked = prompt; return '2'; } };
  const d = fakeDrive({ findFails: { 'File upload': 99 } });
  const agent = makeAgent({ driver: d, smart, attempts: 1, backoffMs: 1, toastMs: 300 });
  await agent.upload('f1');
  assert.ok(asked && asked.includes('1. button "New"') && asked.includes('2. menuitem "File upload"'), 'the model was shown the page\'s real controls');
  assert.ok(d.log.some((x) => x[0] === 'click' && x[1] === 'File upload'), 'and its choice was the thing clicked');
});

test('learning: a renamed control is found by the model ONCE; the verified choice becomes a hint the next run uses without the model', async () => {
  const renamed = [{ i: 1, role: 'button', text: 'New' }, { i: 2, role: 'menuitem', text: 'Upload file' }];   // the UI changed: "File upload" is now "Upload file"
  let asks = 0;
  const ask = async () => { asks++; return '2'; };
  const hints = new Map(), learned = [];
  const learn = (x) => learned.push(x);
  const run = () => { const d = fakeDrive({ findFails: { 'File upload': 99 }, candidates: renamed }); return { d, agent: makeAgent({ driver: d, smart: { ask }, hints, learn, attempts: 1, backoffMs: 1, toastMs: 300 }) }; };
  const one = run(); await one.agent.upload('f1');
  assert.equal(asks, 1, 'the model had to choose');
  assert.deepEqual(hints.get('File upload'), { text: 'Upload file', aria: '', role: 'menuitem' }, 'the verified choice was kept');
  assert.deepEqual(learned.map((x) => x.goal), ['File upload']);
  const two = run(); await two.agent.upload('f2');
  assert.equal(asks, 1, 'the second run did not ask the model: the hint found it');
  assert.ok(two.d.log.some((x) => x[0] === 'click' && x[1] === 'Upload file'), 'it clicked the renamed control');
});

test('a guess that does not verify is not learned: the upload failed, so nothing is kept', async () => {
  const renamed = [{ i: 1, role: 'button', text: 'New' }, { i: 2, role: 'menuitem', text: 'Upload file' }];
  const hints = new Map(), d = fakeDrive({ findFails: { 'File upload': 99 }, candidates: renamed, toast: () => 'upload failed' });
  const agent = makeAgent({ driver: d, smart: { ask: async () => '2' }, hints, attempts: 1, backoffMs: 1, toastMs: 300 });
  await assert.rejects(agent.upload('f1'));
  assert.equal(hints.size, 0, 'Drive never confirmed it, so it is not remembered');
});

test('the model cannot make something up: an answer that names no control clicks nothing', async () => {
  const smart = { ask: async () => '99' };
  const d = fakeDrive({ findFails: { 'File upload': 99 } });
  const agent = makeAgent({ driver: d, smart, attempts: 1, backoffMs: 1, toastMs: 300 });
  await assert.rejects(agent.upload('f1'), /not on the page/);
  assert.ok(!d.log.some((x) => x[0] === 'click' && String(x[1]).startsWith('candidate')), 'nothing invented was clicked');
});
