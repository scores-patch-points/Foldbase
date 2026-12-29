// A winter store (commons-winter.mjs, mailbox.mjs --winter): it takes pieces for others only while its own computer has room, worked out from its own looks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { roomOf, fallsOf } from '../commons-winter.mjs';
import { serve } from '../mailbox/mailbox.mjs';
import { lineOf, extraBits, LEAST } from '../commons-member.mjs';
import { passFor, boxOf } from '../keys/def-ground/box.mjs';
import { solve } from '../relay-work.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import { addFile } from '../connect/data.mjs';

const looks = (n, fall, free = 1e9) => Array.from({ length: n }, (_, i) => ({ free: free - i * fall, held: 0 }));

test('nothing is taken before the computer is known; then the free space beyond its own use, never past the ceiling', () => {
  assert.deepEqual(roomOf(looks(4, 1000), 1e12), { state: 'unknown', reserve: null, room: 0 });
  const r = roomOf(looks(40, 1000), 1e12);
  assert.deepEqual([r.state, r.reserve, r.room], ['measured', 1000, 1e9 - 39 * 1000 - 1000]);
  assert.equal(roomOf(looks(40, 1000), 5000).room, 5000);
  assert.deepEqual(fallsOf([{ free: 100, held: 0 }, { free: 40, held: 60 }]), [0], 'what the store wrote is not the computer\'s use');
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'winter-'));
const disk = (bytes) => () => ({ bsize: 1, bavail: bytes });
const put = (port, name, headers = { 'x-relay-pass': 'cd'.repeat(32) }) => fetch(`http://127.0.0.1:${port}/v1/objects/${name}`, { method: 'PUT', headers, body: 'sealed' }).then((r) => r.status);

test('a stranger is asked to pay, and is refused when there is no room', async () => {
  const roomy = tmp(), full = tmp();
  for (const d of [roomy, full]) fs.writeFileSync(path.join(d, 'looks.json'), JSON.stringify(looks(20, 0)));
  const a = await serve({ datadir: roomy, winter: 1e9, statfs: disk(1e9), work: { warnFill: 0 } }), b = await serve({ datadir: full, winter: 1e9, statfs: disk(0), work: { warnFill: 0 } });
  try { assert.equal(await put(a.port, 'x'), 428); assert.equal(await put(b.port, 'x'), 507); } finally { await a.close(); await b.close(); }
});

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
test('a space of another account puts a file there and reads it back', async () => {
  const d = tmp(); fs.writeFileSync(path.join(d, 'looks.json'), JSON.stringify(looks(20, 0)));
  const s = await serve({ datadir: d, winter: 1e9, statfs: disk(1e9) });
  const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, redundancy: { readBack: true } });
  try {
    await sp.addRoute(`mailbox:http://127.0.0.1:${s.port}`);
    const bytes = new TextEncoder().encode('deeds '.repeat(200));
    await addFile(sp, { name: 'deeds.txt', bytes });
    for (let i = 0; i < 3; i++) { await sp.settle(); await sp.syncOnce(); await sp.redundancy.settled(); }
    const hash = sp.viewAll().find((e) => e.op === 'file+').body.hash;
    assert.equal(await sp.checkFileAt(`mailbox:http://127.0.0.1:${s.port}`, hash), true);
  } finally { sp.close(); await s.close(); }
});

test('nothing is listed to the public, and one space cannot see what another put', async () => {
  const d = tmp(); fs.writeFileSync(path.join(d, 'looks.json'), JSON.stringify(looks(20, 0)));
  const s = await serve({ datadir: d, winter: 1e9, statfs: disk(1e9) }), base = `http://127.0.0.1:${s.port}`;
  const mine = N.mailboxCarrier(base, '', { spaceKey: 'ab'.repeat(32) }), theirs = N.mailboxCarrier(base, '', { spaceKey: 'cd'.repeat(32) });
  try {
    await mine.putNew('w/000001.seg', new TextEncoder().encode('sealed'));
    assert.deepEqual(await mine.list(), ['w/000001.seg']);
    assert.deepEqual(await theirs.list(), []); assert.equal(await theirs.get('w/000001.seg'), null);
    for (const p of ['/v1/list', '/v1/objects/w/000001.seg']) assert.equal((await fetch(base + p)).status, 401, p);
    assert.deepEqual(await (await fetch(`${base}/health`)).json(), { ok: true });
  } finally { await s.close(); }
});

test('two devices keep syncing through a winter store, also after the keys change', async () => {
  const d = tmp(); fs.writeFileSync(path.join(d, 'looks.json'), JSON.stringify(looks(20, 0)));
  const s = await serve({ datadir: d, winter: 1e9, statfs: disk(1e9) });
  const mk = () => ({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  const A = await openSpace(mk()), opened = [A];
  const pass = async (...sp) => { for (let i = 0; i < 3; i++) for (const x of sp) { await x.settle(); await x.syncOnce(); } };
  try {
    const route = `mailbox:http://127.0.0.1:${s.port}`;
    const l1 = await A.share({ routes: [route] }); await pass(A);
    const G = await openSpace({ ...mk(), join: l1 }); opened.push(G);
    const H = await openSpace({ ...mk(), join: await A.share({ routes: [route] }) }); opened.push(H);
    await pass(G, H, A);
    await A.removeDevices([H.devicePub]); await pass(A, G);
    A.append('ws+', { id: 'w:after', name: 'after' }); await pass(A, G);
    assert.ok(G.view().some((e) => e.body && e.body.id === 'w:after'), 'the device that stayed reads what was written after');
  } finally { for (const x of opened) x.close(); await s.close(); }
});

test('a member that holds more than the usual pays more for each doubling; the others do not', () => {
  const line = lineOf([10, 11, 12, 13, 14, 15, 16], 0);
  assert.ok(line >= 13 && line < 20, String(line));
  assert.equal(extraBits(line, 12), 0); assert.equal(extraBits(line, line * 8), 3);
  assert.equal(lineOf([5000]), null); assert.equal(extraBits(null, 1e9), 0);
});

test('at the store: the price asked of a heavy box is higher than the price asked of a light one', async () => {
  const d = tmp(); fs.writeFileSync(path.join(d, 'looks.json'), JSON.stringify(looks(20, 0)));
  const s = await serve({ datadir: d, winter: 1e9, statfs: disk(1e9), lineMs: 0, work: { boxBits: 4, unitBits: 4, warnFill: 0 } }), base = `http://127.0.0.1:${s.port}`;
  const key = (c) => c.repeat(64), of = (c) => N.mailboxCarrier(base, '', { spaceKey: key(c) });
  try {
    for (const c of 'abcde') await of(c).putNew('small', new Uint8Array(200));
    const asked = async (pass) => (await (await fetch(`${base}/v1/objects/next`, { method: 'PUT', headers: { 'x-relay-pass': await passFor(pass, base) }, body: new Uint8Array(20000) })).json()).work.bits;
    await of('f').putNew('big', new Uint8Array(3_000_000));
    const [heavy, light] = [await asked(key('f')), await asked(key('a'))];
    assert.ok(heavy > light, `heavy ${heavy}, light ${light}`);
  } finally { await s.close(); }
});

test('work done for one box does not serve another, and a cut-off write leaves nothing behind', async () => {
  const d = tmp(); fs.mkdirSync(path.join(d, 'objects'), { recursive: true }); fs.writeFileSync(path.join(d, 'objects', 'x~0a1b'), 'half');
  const s = await serve({ datadir: d, open: true, work: { boxBits: 8, unitBits: 8, warnFill: 0 } }), url = `http://127.0.0.1:${s.port}/v1/objects/x`, body = new Uint8Array(100);
  try {
    assert.equal(fs.existsSync(path.join(d, 'objects', 'x~0a1b')), false);
    const put = (pass, work) => fetch(url, { method: 'PUT', headers: { 'x-relay-pass': pass, ...(work ? { 'x-relay-work': work } : {}) }, body });
    const one = 'ab'.repeat(32), two = 'cd'.repeat(32), a = (await (await put(one)).json()).work;
    const paid = await solve({ box: await boxOf(one), name: 'x', size: 100, ...a });
    assert.equal((await put(two, paid)).status, 428, 'another box must do its own');
    assert.equal((await put(one, paid)).status, 201);
  } finally { await s.close(); }
});

test('a crowd of tiny boxes does not drag the usual under an honest member', () => {
  const line = lineOf([...Array(2000).fill(120), 3e6]);
  assert.ok(line >= LEAST); assert.equal(extraBits(line, 100_000), 0);
});

test('a mailbox with no token follows the key: a removed device is left in the old box', async () => {
  const d = tmp(); const s = await serve({ datadir: d, open: true, work: { boxBits: 4, unitBits: 4 } });
  const mk = () => ({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  const route = `mailbox:http://127.0.0.1:${s.port}`, A = await openSpace(mk()), opened = [A];
  const pass = async (...sp) => { for (let i = 0; i < 3; i++) for (const x of sp) { await x.settle(); await x.syncOnce(); } };
  const boxes = () => fs.readdirSync(path.join(d, 'objects', 'box'));
  try {
    const l1 = await A.share({ routes: [route] }); await pass(A);
    const G = await openSpace({ ...mk(), join: l1 }); opened.push(G);
    const H = await openSpace({ ...mk(), join: await A.share({ routes: [route] }) }); opened.push(H);
    await pass(G, H, A);
    const before = boxes();
    await A.removeDevices([H.devicePub]); await pass(A, G, A);
    A.append('ws+', { id: 'w:secret', name: 'after' }); await pass(A, G, H);
    assert.equal(boxes().filter((b) => !before.includes(b)).length, 1, 'a new box for the new key');
    assert.ok(G.view().some((e) => e.body && e.body.id === 'w:secret'), 'the device that stayed follows');
    assert.ok(!H.view().some((e) => e.body && e.body.id === 'w:secret'));
    await A.pruneEpochs?.(); await pass(A, G);
    const late = await openSpace({ ...mk(), join: await A.share({ routes: [route] }) }); opened.push(late); await pass(late);
    assert.ok(late.view().some((e) => e.body && e.body.id === 'w:secret'), 'a device added after pruning finds the space');
  } finally { for (const x of opened) x.close(); await s.close(); }
});
