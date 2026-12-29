import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { workerPass, liveTriggers, automations, stepsOf } from '../worker.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));

const open = (o) => openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, iterations: 1000, ...o });
const graph = { name: 'search', nodes: [{ id: 'j', type: 'job', fields: { name: 'search' } }], edges: [] };

test('two devices, one relay: a once trigger runs on one; a device without the job leaves it', async () => {
  const rl = await startRelay({ port: 0 });
  try {
    const a = await open({ passphrase: 'pw' }), link = await a.share({ routes: [`relay:${rl.url}`] });
    a.append('auto+', graph);
    a.registerTrigger({ id: 't1', auto: 'search', type: 'poll', intervalMs: 3_600_000, once: true });
    await a.syncOnce(); await a.settle();
    const b = await open({ join: link, passphrase: 'pw2' }), c = await open({ join: link, passphrase: 'pw3' });
    for (const s of [b, c]) { await s.syncOnce(); await s.settle(); }
    let runs = 0; const jobs = { search: async () => { runs++; return { ok: true, text: 'done' }; } };
    const now = Date.now(), opts = { now, owners: false };
    const approved = async (s) => { const t = liveTriggers(s)[0]; return { [t.id]: await stepsOf(t.body, automations(s).byName.get('search')) }; };
    const none = await workerPass(c, {}, { ...opts, approved: await approved(c) });
    assert.equal(none.pollSkipped[0].why, 'another device does this job');
    const got = await Promise.all([a, b].map(async (s) => workerPass(s, { jobs }, { ...opts, approved: await approved(s) })));
    assert.equal(runs, 1, JSON.stringify(got));
    assert.equal(got.flatMap((r) => r.poll).length, 1);
    for (const s of [a, b, c]) s.close();
  } finally { await rl.close(); }
});
