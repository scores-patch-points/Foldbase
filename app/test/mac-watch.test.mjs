// the programs on this Mac (hyphae/flows.mjs): nettop's lines read right, nothing lost between lines and programs, a record that is one line, and shown to this Mac alone
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { farOf, readLook, nameOf, makeWatch, macRoute } from '../hyphae/flows.mjs'; import { macRows, shown } from '../heimdall.mjs';
const LOOK = ['Google Chrome H.12,300,40,', 'tcp4 192.168.1.5:63077<->93.184.216.34:443,200,30,', 'tcp6 2600:1::a116.63449<->2606:4700::9b1.443,50,10,', 'udp4 *:*<->*:*,,,', 'syslogd.353,0,70,', 'udp4 192.168.1.5:58893<->192.168.1.1:53,0,70,'], t0 = new Date(2026, 11, 31, 12).getTime();
const room = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mac-')), w = (dir, o = {}) => makeWatch({ dir, platform: 'darwin', now: () => t0, ...o }), lines = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort().flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
test('the far end of a line', () => {
  assert.deepEqual([LOOK[1], LOOK[2], LOOK[3], LOOK[5], 'tcp4 127.0.0.1:1<->127.0.0.1:2', 'tcp6 fe80::1%en0.5<->fe80::2%en0.6'].map((l) => farOf(l.split(',')[0])), ['93.184.216.34', '2606:4700::9b1', '', 'your own network', 'this Mac', 'your own network']);
  assert.equal(nameOf('/Applications/Google Chrome.app/Contents/Frameworks/X/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper'), 'Google Chrome'); assert.equal(nameOf('/usr/sbin/syslogd'), 'syslogd');
});
test('what a program moved is all there, also over connections that ended; the record is one line and adds up again', (t) => {
  const dir = room(); t.after(() => fs.rmSync(dir, { recursive: true })); const a = w(dir); for (let i = 0; i < 200; i++) a.took(readLook(LOOK), t0 + i * 5000); const many = lines(dir).length; a.flush();
  const rows = w(dir).look().rows, of = (who) => rows.filter((r) => r.who === who).reduce((s, r) => [s[0] + r.in, s[1] + r.out], [0, 0]); assert.deepEqual(of('Google Chrome H'), [60000, 8000]); assert.deepEqual(of('syslogd'), [0, 14000]); assert.ok(rows.some((r) => r.to === 'connections that have ended' && r.in === 10000));
  assert.ok(many < 12, `${many} entries for 200 looks`); const L = lines(dir); assert.ok(L.every((e, i) => (i ? e.of[0] === L[i - 1].id : !e.of.length))); assert.equal(fs.statSync(path.join(dir, '2026-12-31.jsonl')).mode & 0o777, 0o600);
});
test('the day turns: yesterday is not in today, and the line goes on', (t) => {
  const dir = room(); t.after(() => fs.rmSync(dir, { recursive: true })); const day = new Date(2027, 0, 1, 0, 0, 2).getTime(), a = w(dir, { now: () => day }); a.took(readLook(LOOK), day - 9000); a.took(readLook(LOOK), day - 4000); a.took(readLook(LOOK), day); a.flush();
  assert.equal(a.look().rows.reduce((s, r) => s + r.in, 0), 300); assert.equal(fs.readdirSync(dir).length, 2); const L = lines(dir); assert.ok(L.every((e, i) => !i || e.of[0] === L[i - 1].id));
});
test('deleting takes every day off the disk and leaves only that it was done', (t) => { const dir = room(); t.after(() => fs.rmSync(dir, { recursive: true })); const a = w(dir); a.took(readLook(LOOK), t0); a.forget(); assert.deepEqual(lines(dir).map((e) => e.body.k), ['forgot']); assert.equal(a.look().rows.length, 0); });
test('only a page on this Mac is answered: not a paired phone, not a tunnel', async () => {
  const ask = async (host, far = '127.0.0.1', more = {}) => { let code; await macRoute({ method: 'POST', headers: { host, ...more }, socket: { remoteAddress: far } }, null, 'mac-look', (r, c) => { code = c; }, { look: () => ({ rows: [] }) }); return code; };
  assert.equal(await ask('localhost:8893'), 200); assert.equal(await ask('me.ngrok.app'), 403); assert.equal(await ask('localhost', '192.168.1.9'), 403); assert.equal(await ask('localhost', '127.0.0.1', { 'x-forwarded-for': '1.2.3.4' }), 403);
});
test('on the screen: a row for each program under This Mac, and one for all of them among the rest', () => {
  const R = macRows([{ who: 'Mail', to: '1.2.3.4', in: 5, out: 9, at: 2 }, { who: 'curl', to: 'this Mac', in: 1, out: 0, at: 1 }], { '1.2.3.4': 'mail.example' }); assert.deepEqual(shown(R, 'This Mac').map((r) => [r.who, r.dir, r.far]), [['Mail', 'Out', 1], ['curl', 'In', 0]]); assert.deepEqual(shown(R, 'All').map((r) => r.who), ['2 programs']); assert.deepEqual(R[0].facts[2], ['mail.example', '14 bytes']);
});
