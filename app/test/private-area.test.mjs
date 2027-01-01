// private-area.mjs: the second locked place. What is attacked: the same password in another dress, the Foldbase's password, what lies on the disk, every way data can leave a Foldbase, and messages kept there.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../private-area.mjs';
import { openSpace } from '../engine.mjs';
import { meshChat } from '../mesh-chat.mjs';
import { pairs } from '../pairs.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), stops = []; after(async () => { for (const s of stops.reverse()) try { await s(); } catch { /* closed */ } });
const FIRST = 'Blue Kettle on the 9th', SECOND = 'thirty geese cross my roof', at = () => ({ space: 'Work', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, iterations: 1000 }), make = async (o = at()) => { const a = await P.make({ ...o, first: FIRST, second: SECOND }); stops.push(() => a.close()); return a; };
const bytesIn = async (b) => { const out = []; for (const s of await b.streams()) for (const { record } of await b.chunks(s)) for (const x of [record.iv, record.ct]) out.push(Buffer.from(x)); return Buffer.concat(out); };

test('a second password that is the first in another dress is refused; a different one is not, in any writing', () => {
  for (const x of [FIRST, FIRST.toUpperCase(), 'blue  kettle on the 9th', 'Blue Kettle on the 10th', 'Blue Kettle on the 9th!!', 'my Blue Kettle on the 9th too', 'ht9 eht no eltteK eulB', 'Ｂlue Kettle on the 9th', 'B1ue K3ttle 0n the 9th', 'Kettle lives in the garden']) assert.equal(P.tooClose(FIRST, x), 'SAME', x);
  for (const x of ['', 'short', 'aaaaaaaaaaaaaaaa', 'abababababababab']) assert.equal(P.tooClose(FIRST, x), 'SHORT', x);
  for (const x of [SECOND, 'велосипед под дождём', '三十只鹅飞过我的屋顶回家去了', 'k7#Vq2!mZx94Lp']) assert.equal(P.tooClose(FIRST, x), null, x); assert.equal(P.tooClose('', SECOND), null); assert.equal(P.tooClose('велосипед под дождём', 'Велосипед под Дождём 2'), 'SAME');
});
test('it opens with its own password and with no other, and is made once', async () => {
  const o = at(); await assert.rejects(P.make({ ...o, first: FIRST, second: FIRST + '1' }), { code: 'SAME' }); assert.equal(await P.made(o.backend), false, 'and nothing was made'); const a = await make(o); a.append('dm-in+', { id: 'm1', pair: 'p1', x: 'meet at the old mill' }); await a.settle(); a.close(); assert.equal(await P.made(o.backend), true);
  await assert.rejects(P.unlock({ ...o, second: FIRST }), { code: 'WRONG_PASSPHRASE' }); await assert.rejects(P.unlock({ ...o, second: '' }), { code: 'NEEDS' }); await assert.rejects(P.make({ ...o, first: FIRST, second: SECOND }), { code: 'THERE' });
  const b = await P.unlock({ ...o, second: SECOND }); stops.push(() => b.close()); assert.equal(b.view().find((e) => e.op === 'dm-in+').body.x, 'meet at the old mill');
});
test('nothing of it is in the Foldbase beside it, and what lies on the disk says nothing', async () => {
  const m = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }, main = await openSpace({ name: 'Work', ...m, cells, passphrase: FIRST, iterations: 1000, autosync: false }); stops.push(() => main.close()); const o = at(), a = await make(o);
  a.append('mesh+', { id: 'x1', peer: 'n:' + 'a1'.repeat(32), x: 'meet at the old mill', hops: 0 }); await a.keepSecret('matrix-chat', { token: 'tok-old-mill' }); await a.settle(); main.append('ws+', { id: 'w', name: 'a table' }); await main.settle();
  assert.ok(!JSON.stringify(main.viewAll()).includes('mill')); assert.equal(await main.keptSecret('matrix-chat'), null); assert.deepEqual(await a.keptSecret('matrix-chat'), { token: 'tok-old-mill' }); const disk = Buffer.concat([await bytesIn(o.backend), await bytesIn(o.blobBackend)]); assert.ok(disk.length > 200); assert.equal(disk.includes('mill'), false);
});
test('every way out of a Foldbase is refused here, and so is whatever the engine learns to do later', async () => {
  const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); stops.push(() => s.close()); const a = await make(), names = Object.getOwnPropertyNames(s).filter((k) => !P.ALLOWED.includes(k)); assert.ok(names.length > 100, `${names.length}`);
  for (const k of ['share', 'ownLink', 'deviceLink', 'exportFile', 'mirrorLink', 'addRoute', 'addLocalRoute', 'setAudience', 'exportIdentity', 'assistantLink', 'readerLink', 'sponsorLink', 'shareFile', 'syncOnce', 'aiRecord', 'keepAiRecord', 'raw']) { assert.ok(names.includes(k), `${k} is still what it is called`); }
  for (const k of [...names.filter((n) => !['logName', 'mirror', 'audience', 'devices'].includes(n)), 'somethingNew']) assert.throws(() => a[k](), { code: 'PRIVATE' }, k);
  assert.throws(() => { a.share = () => 1; }, { code: 'PRIVATE' }); assert.deepEqual(Object.keys(a), []); assert.equal(JSON.stringify(a), undefined === JSON.stringify(a) ? undefined : '{}'); assert.equal(a.audience(), 'me'); assert.equal(a.owner().here, true);
});
test('left alone it locks; used, it stays; locked, it gives nothing', async () => {
  const a = await make(); a.append('ws+', { id: 'k', name: 'kept' }); await a.settle(); let f = null, n = 0, said = 0; const t = P.locksAfter(a, 1000, { set: (g) => { f = g; n++; return n; }, clear: () => {}, onLock: () => said++ }); t.touch(); assert.equal(n, 2); assert.equal(t.locked, false); f(); f(); assert.equal(t.locked, true); assert.equal(said, 1); t.touch(); assert.equal(n, 2);
  for (const f of [() => a.view(), () => a.viewAll(), () => a.owner(), () => a.append('ws+', { id: 'z', name: 'late' }), () => a.keptSecret('x')]) assert.throws(f, { code: 'LOCKED' }); a.close();
});
test('messages by radio and between two Foldbases are kept in it as in a Foldbase', async () => {
  const a = await make(), sent = [], box = [{ peer: 'n:' + 'a1'.repeat(32), who: 'Ann', text: 'Are you there?', hops: 0, sentAt: 1767000000000 }], chat = meshChat(a, { info: { name: 'R' }, closed: false, next: async () => box.shift() || null, sendNode: async (k, x) => { sent.push(x); return { got: true }; } });
  assert.equal(await chat.take(), 1); a.append('mesh-out+', { id: 'o1', peer: 'n:' + 'a1'.repeat(32), x: 'Yes' }); await a.settle(); await chat.flush(); assert.equal(sent.length, 1); assert.equal(a.view().find((e) => e.op === 'mesh+').body.x, 'Are you there?');
  const one = pairs(a, { routes: () => [] }), other = pairs(await make(), { routes: () => [] }); const way = await one.propose({ me: 'Ann', name: 'Bob', places: ['https://relay.invalid'] }), back = await other.join(way.text, { me: 'Bob' }); await one.learn(way.id, back.text, { keep: true }); await one.send(way.id, 'only for you'); assert.ok(one.list().pairs.find((p) => p.id === way.id).messages.some((m) => m.x === 'only for you')); one.close(); other.close();
});
