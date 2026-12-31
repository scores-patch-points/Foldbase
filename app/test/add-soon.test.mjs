// ADDING A DEVICE OVER SEVERAL RELAYS (engine `soon`): a slow one and a silent one hold up neither the device that gives nor the one that joins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
/** a relay each of whose answers takes `ms`; null: it never answers */
async function fronted(ms) {
  const relay = await startRelay({ port: 0 }), at = new URL(relay.url);
  const server = http.createServer((req, res) => { if (ms === null) return; setTimeout(() => { const up = http.request({ host: at.hostname, port: at.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }); up.on('error', () => res.destroy()); req.pipe(up); }, ms); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { route: `relay:http://127.0.0.1:${server.address().port}`, close: async () => { server.closeAllConnections(); server.close(); await relay.close(); } };
}

test('one good relay is enough to give a way in and to join by it, and nothing is missing', { timeout: 60_000 }, async () => {
  const fronts = await Promise.all([fronted(1500), fronted(null), fronted(0)]), opened = [];
  const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...o }); opened.push(s); return s; };
  try {
    const mac = await open(); for (let i = 0; i < 5; i++) mac.append('ws+', { id: `w${i}`, name: `note ${i}` }); await mac.settle();
    let from = Date.now(); const link = await mac.ownLink({ routes: fronts.map((f) => f.route), refreshable: true, soon: true }); assert.equal(await mac.sendNow(), true); const gave = Date.now() - from;
    from = Date.now(); const phone = await open({ join: link, soon: true }); const joined = Date.now() - from;
    const has = new Set(phone.viewAll().map((e) => e.id)); assert.deepEqual(mac.viewAll().filter((e) => !has.has(e.id)).map((e) => e.op), [], 'every record is there');
    console.log(`gave in ${gave} ms, joined in ${joined} ms`);
    assert.ok(gave < 4000, `giving the way in waited for a bad relay: ${gave} ms`); assert.ok(joined < 4000, `joining waited for a bad relay: ${joined} ms`);
    // what the new device writes comes back
    phone.append('ws+', { id: 'back', name: 'from the phone' }); await phone.settle(); assert.equal(await phone.sendNow(), true);
    assert.equal(await mac.takeNow(() => mac.view().some((e) => e.body?.id === 'back' && e.ok)), true, 'and it counts there');
  } finally { for (const s of opened) s.close(); await Promise.all(fronts.map((f) => f.close())); }
});
