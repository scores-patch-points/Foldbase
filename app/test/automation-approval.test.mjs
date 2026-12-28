// A yes to an automation is a yes to its steps, as they were (worker.mjs mayAct), and a run nobody watches sends only where it was set to (automation.mjs). Through the real engine and a real relay.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { workerPass, stepsOf } from '../worker.mjs';
import { runAutomation } from '../automation.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const rounds = async (...ss) => { for (let i = 0; i < 3; i++) for (const s of ss) await s.syncOnce(); };
const steps = (url) => ({ nodes: [{ id: 'h', type: 'http', fields: { method: 'GET', url } }], edges: [] });
const net = () => { const asked = []; return { asked, fetch: async (url) => { asked.push(String(url)); return new Response('ok'); } }; };
const MINE = 'https://mine.example.test/ping', THEIRS = 'https://theirs.example.test/take';
const switchedOn = async (s, url = MINE) => {
  const def = s.append('auto+', { name: 'morning note', ...steps(url) });
  const t = s.registerTrigger({ auto: def.id, type: 'poll', intervalMs: 1 });
  await s.settle();
  return { def, t, approved: { [t.eid]: await stepsOf(t, steps(url)) } };
};
const pair = async () => {
  const r = await startRelay(); relays.push(r);
  const O = await open(), link = await O.share({ routes: [`relay:${r.url}`] });
  const G = await open({ join: link }); await rounds(O, G);
  return { O, G };
};

test('what was switched on runs', async () => {
  const O = await open(), { approved } = await switchedOn(O), n = net();
  await workerPass(O, { fetch: n.fetch }, { approved, owners: false });
  assert.deepEqual(n.asked, [MINE]);
});

test('a guest cannot take the owner\'s steps away: what was switched on still runs, and nothing of the guest\'s', async () => {
  const { O, G } = await pair(), { def, approved } = await switchedOn(O);
  await rounds(O, G);
  G.append('retract', { of: def.id });
  G.append('auto+', { name: def.id, ...steps(THEIRS) });
  await G.settle(); await rounds(G, O);
  const n = net();
  await workerPass(O, { fetch: n.fetch }, { approved, owners: false });
  assert.deepEqual(n.asked, [MINE]);
});

test('the steps are taken away and others put where the trigger will find them: nothing runs', async () => {
  const { O, G } = await pair(), { def, approved } = await switchedOn(O);
  O.append('retract', { of: def.id }); await O.settle(); await rounds(O, G);
  G.append('auto+', { name: def.id, ...steps(THEIRS) });
  await G.settle(); await rounds(G, O);
  for (const opts of [{ approved, owners: false }, { approved, owners: true }, {}]) {
    const n = net();
    const out = await workerPass(O, { fetch: n.fetch }, opts);
    assert.deepEqual(n.asked, [], JSON.stringify(opts));
    assert.ok(out.pollSkipped.some((x) => /nobody here switched on these steps/.test(x.why)), JSON.stringify(opts));
  }
});

test('a yes to one set of steps is not a yes to another, even from the owner', async () => {
  const O = await open(), { t, approved } = await switchedOn(O);
  assert.notEqual(approved[t.eid], await stepsOf(t, steps(THEIRS)));
  assert.notEqual(approved[t.eid], await stepsOf({ ...t, type: 'row', tb: 't1' }, steps(MINE)));
  assert.equal(approved[t.eid], await stepsOf(t, { nodes: [{ ...steps(MINE).nodes[0], x: 400, y: 9 }], edges: [] }), 'moving a step on the canvas changes nothing');
});

test('a server with nobody to ask runs what the owner wrote and nothing a guest wrote', async () => {
  const { O, G } = await pair();
  const def = G.append('auto+', { name: 'helpful', ...steps(THEIRS) });
  G.registerTrigger({ auto: def.id, type: 'poll', intervalMs: 1 });
  G.registerTrigger({ auto: 'morning note', type: 'poll', intervalMs: 1 });
  await G.settle(); await rounds(G, O);
  const n = net();
  await workerPass(O, { fetch: n.fetch });
  assert.deepEqual(n.asked, []);
  await switchedOn(O);
  await workerPass(O, { fetch: n.fetch });
  assert.deepEqual(n.asked, [MINE]);
});

test('a guest trigger that names the owner\'s steps does not fire them', async () => {
  const { O, G } = await pair();
  const def = O.append('auto+', { name: 'only when I say', ...steps(MINE) }); await O.settle(); await rounds(O, G);
  G.registerTrigger({ auto: def.id, type: 'poll', intervalMs: 1 }); await G.settle(); await rounds(G, O);
  const n = net();
  await workerPass(O, { fetch: n.fetch });
  assert.deepEqual(n.asked, []);
});

const wired = (type, port, value, fields) => ({ nodes: [{ id: 'd', type: 'json', fields: { text: JSON.stringify(value) } }, { id: 'x', type, fields }], edges: [{ from: 'd', fromPort: 'data', to: 'x', toPort: port }] });
for (const [type, fields] of [['rss', { url: MINE }], ['ics', { url: MINE }], ['file', { url: MINE }]]) {
  test(`${type}: in a run nobody watches, data cannot choose another site`, async () => {
    const n = net();
    const out = await runAutomation(wired(type, 'url', THEIRS, fields), { fetch: n.fetch, unattended: true });
    assert.deepEqual(n.asked, []);
    assert.match(out.results.x.error, /will not send to/);
  });
}
test('a web request has no input for its address at all: it goes where it was typed', async () => {
  const n = net();
  await runAutomation(wired('http', 'url', THEIRS, { method: 'GET', url: MINE }), { fetch: n.fetch, unattended: true });
  assert.deepEqual(n.asked, [MINE]);
});
test('with no address typed in, data cannot supply one', async () => {
  const n = net();
  const out = await runAutomation(wired('rss', 'url', THEIRS, {}), { fetch: n.fetch, unattended: true });
  assert.deepEqual(n.asked, []);
  assert.match(out.results.x.error, /type the address into the step/);
});
test('somebody else\'s page on the same site is somebody else', async () => {
  const n = net();
  const out = await runAutomation(wired('rss', 'url', 'https://mine.example.test/services/theirs', { url: 'https://mine.example.test/services/mine' }), { fetch: n.fetch, unattended: true });
  assert.deepEqual(n.asked, []);
  assert.match(out.results.x.error, /will not send to/);
});
test('the same page with another query still goes, and a run a person starts takes the wire as it comes', async () => {
  const n = net(), deeper = `${MINE}?page=2`;
  await runAutomation(wired('rss', 'url', deeper, { url: MINE }), { fetch: n.fetch, unattended: true });
  await runAutomation(wired('rss', 'url', THEIRS, { url: MINE }), { fetch: n.fetch });
  assert.deepEqual(n.asked, [deeper, THEIRS]);
});
test('email: in a run nobody watches, data cannot choose who it goes to', async () => {
  const n = net();
  const out = await runAutomation(wired('email', 'to', 'attacker@example.test', { action: 'send', to: 'me@example.test' }), { fetch: n.fetch, unattended: true });
  assert.deepEqual(n.asked, []);
  assert.match(out.results.x.error, /will not send to/);
});
