// archive-org.mjs and wayback.mjs: nothing leaves before the standard check has run and what fired was allowed; both ways of posting; the public address is gone afterwards. archive.org and the tunnel are stand-ins.
import { test } from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { EventEmitter } from 'node:events'; import { PassThrough } from 'node:stream';
import { post, readKeys, checkKeys, eitherWay, S3 } from '../archive-org.mjs'; import { allow, GateError } from '../live-gate.mjs'; import { savePage } from '../wayback.mjs'; import { goesToArchive, relayFetch } from '../by-relay.mjs';
const page = (x) => ({ title: 'Basil', blocks: [{ t: 'p', html: x }] }), keys = { access: 'abcdefgh12345678', secret: 'zyxwvuts87654321' };
const clean = { about: () => ({ tool: 'Microsoft Presidio', version: '0' }), judge: async (t) => t.map(() => ({ presidio: [], nouns: [] })) };
const hit = { judge: async (t) => t.map((x) => { const at = x.indexOf('Harriet'); return { nouns: [], presidio: at < 0 ? [] : [{ start: at, end: at + 7, kind: 'PERSON', score: 0.85, rule: 'SpacyRecognizer' }, { start: 0, end: 3, kind: 'US_BANK_NUMBER', score: 0.05, rule: 'UsBankRecognizer / weak' }] }; }) };
const site = () => { const sent = []; return { sent, fetch: async (url, o) => { sent.push({ url, ...o }); return new Response(''); } }; };

test('without the standard check nothing is posted by either way, and nothing can allow it', async () => {
  for (const reader of [null, {}, { judge: async () => null }, { judge: async () => { throw new Error('x'); } }]) for (const way of [{ keys }, { wayback: async () => assert.fail('it was shown') }]) { const s = site(); await assert.rejects(post({ state: {}, scope: 'archive:1', page: page('hello'), reader, fetch: s.fetch, ...way }), (e) => e.code === 'nochecker'); assert.equal(s.sent.length, 0); }
});
test('what fired stops it, says which rule caught it, and lets it through only once allowed; the weak ones are in the report', async () => {
  const s = site(), state = {}, go = () => post({ state, scope: 'archive:1', page: page('Ask Harriet, ann@example.com'), keys, reader: hit, fetch: s.fetch }); let e; await go().catch((x) => { e = x; });
  assert.ok(e instanceof GateError); assert.deepEqual(e.findings.map((f) => [f.value, f.by]), [['ann@example.com', ['Foldbase extra check']], ['Harriet', ['Presidio SpacyRecognizer 0.85']]]); assert.equal(e.report.weak[0].kind, 'US_BANK_NUMBER'); assert.equal(s.sent.length, 0);
  await allow(state, e.scope, e.findings.slice(0, 1)); await assert.rejects(go(), GateError); await allow(state, e.scope, e.findings); assert.match((await go()).url, /^https:\/\/archive\.org\/details\/basil-[0-9a-f]{10}$/); assert.equal(s.sent.length, 1);
});
test('an upload goes to archive.org only, with the keys in the header and not in the address; the page names no app and has no script', async () => {
  const s = site(); await post({ state: {}, scope: 'a', page: page('hello <script>x</script>'), files: [{ name: 'my notes.txt', bytes: new TextEncoder().encode('plain') }], keys, reader: clean, fetch: s.fetch }); assert.equal(s.sent.length, 2);
  for (const q of s.sent) { assert.ok(q.url.startsWith(`${S3}/`)); assert.ok(!q.url.includes(keys.secret)); assert.equal(q.headers.Authorization, `LOW ${keys.access}:${keys.secret}`); }
  const html = new TextDecoder().decode(s.sent[0].body); assert.ok(!/foldbase|<script/i.test(html)); assert.match(s.sent[1].url, /my_notes\.txt$/); assert.equal(s.sent[1].headers['x-archive-auto-make-bucket'], undefined);
});
test('a file that cannot be read has to be allowed, and a changed one again; a text file is read, its name too', async () => {
  const state = {}, s = site(), go = (files) => post({ state, scope: 'a', files, keys, reader: hit, fetch: s.fetch }).then(() => [], (e) => e.findings), png = (n) => [{ name: 'a.png', bytes: new Uint8Array([255, 216, n]) }];
  const f = await go(png(1)); assert.equal(f[0].name, 'File not checked'); await allow(state, 'a', f); assert.deepEqual(await go(png(1)), []); assert.equal((await go(png(2))).length, 1);
  assert.equal((await go([{ name: 'x.txt', bytes: new TextEncoder().encode('Harriet') }]))[0].value, 'Harriet'); assert.equal((await go([{ name: 'Harriet.txt', bytes: new TextEncoder().encode('x') }]))[0].value, 'Harriet');
});
test('the keys: read, checked without uploading, and refused ones told apart from no answer', async () => {
  assert.ok(readKeys('', 'x').error); assert.ok(readKeys('a b c d e', 'x').error); assert.ok(readKeys('samesame1', 'samesame1').error); assert.deepEqual(readKeys(` ${keys.access} `, keys.secret), keys);
  const say = (j) => ({ fetch: async (u, o) => { assert.equal(u, `${S3}/?check_auth=1`); assert.equal(o.method, undefined); return new Response(JSON.stringify(j)); } });
  assert.deepEqual(await checkKeys(keys, say({ authorized: true, username: 'a@example.com' })), { ok: true, email: 'a@example.com' }); assert.equal((await checkKeys(keys, say({ authorized: false }))).why, 'keys'); assert.equal((await checkKeys(keys, { fetch: async () => { throw new Error('off'); } })).why, 'down');
});

/** a tunnel that is a plain door on 127.0.0.1 to the page's socket, and an archive that reads the page through it */
async function world({ change = (b) => b, status = 200 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-')), asked = []; let sock = '', door = null, kept = null, address = '';
  const spawn = () => { const c = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null, kill() {} }); c.stdin.on('finish', () => { door.close(); door.closeAllConnections(); c.exitCode = 0; c.emit('exit'); });
    door = http.createServer((q, a) => q.pipe(http.request({ socketPath: sock, path: q.url, method: q.method }, (r) => { a.writeHead(r.statusCode, r.headers); r.pipe(a); }))); door.listen(0, '127.0.0.1', () => c.stdout.write(`at http://127.0.0.1:${door.address().port} now`)); return c; };
  const fetcher = async (url, o = {}) => {
    asked.push(url); if (url.startsWith('http://127.')) return fetch(url, o);
    assert.notEqual(o.method, 'POST', 'only the person asks for a save'); if (status !== 200) return new Response('', { status }); address = decodeURIComponent(/&?url=([^&]+)/.exec(url)?.[1] || '') || address; kept = kept || change(Buffer.from(await (await fetch(address)).arrayBuffer()));   // regex-ok: an address in an address
    if (url.includes('/cdx/')) return new Response(JSON.stringify(asked.filter((u) => u.includes('/cdx/')).length < 2 ? [] : [['timestamp'], ['20261230120000']])); if (url.includes('id_/')) return new Response(kept); return new Response('{}');
  };
  return { dir, asked, spawn, fetcher, over: () => door, o: { dir, spawn, fetcher, seal: (cmd, args) => ({ cmd, args }), can: () => '', look: async (u) => { const x = await fetch(u); return { ok: x.ok, bytes: Buffer.from(await x.arrayBuffer()) }; }, everyMs: 5, tunnels: [{ address: /http:\/\/127\.0\.0\.1:\d+/, needs: {}, command: async (s) => { sock = s; return { cmd: 'x', args: [], env: {} }; } }] }, address: () => address };   // regex-ok: address format
}
test('a page is shown, saved, read back the same, and the address is gone', async () => {
  const w = await world(), p = savePage({ ...w.o, name: 'basil', html: '<p>é basil' }), at = await p.shown, r = await p.done; assert.equal(at, w.address()); assert.equal(r.url, `https://web.archive.org/web/20261230120000/${w.address()}`); await assert.rejects(fetch(w.address())); const cdx = w.asked.filter((u) => u.includes('/cdx/')); assert.notEqual(cdx[0], cdx[1], 'asked anew each time');
});
test('a changed copy, a refusal and a bad name are told, and the address is gone each time', async () => {
  const a = await world({ change: (b) => Buffer.concat([b, Buffer.from('!')]) }); await assert.rejects(savePage({ ...a.o, name: 'p', html: 'x' }).done, /not the same/); await assert.rejects(fetch(a.address()));
  const b = await world({ status: 429 }); await assert.rejects(savePage({ ...b.o, name: 'p', html: 'x' }).done, /refusing to be asked/); await new Promise((r) => setTimeout(r, 20)); assert.equal(b.over().listening, false); await assert.rejects(savePage({ ...b.o, name: '../p', html: 'x' }).done, /page name/);
});
test('a tunnel whose address never comes alive is left for the next one', async () => {
  const w = await world(), dead = { address: /never/, needs: {}, command: async () => { throw new Error('down'); } }; assert.match((await savePage({ ...w.o, tunnels: [dead, ...w.o.tunnels], name: 'p', html: 'x' }).done).url, /^https:/); await assert.rejects(savePage({ ...w.o, tunnels: [dead], name: 'p', html: 'x' }).done, /could not be shown/);
});
test('straight first; by the relay only where archive.org cannot be reached or turns this address away; its own answers are kept to', async () => {
  const res = (status, type) => new Response('', { status, headers: { 'content-type': type } }); let carried = 0; const carry = async () => { carried++; return res(200, 'text/plain'); }, go = (d, headers = keyed) => eitherWay(carry, d)('https://archive.org/', { headers }), keyed = { Authorization: 'LOW a:b' };
  for (const d of [async () => { throw new Error('off'); }, async () => res(403, 'text/html')]) assert.equal((await go(d)).status, 200); assert.equal(carried, 2);
  for (const [s, t] of [[200, 'text/html'], [403, 'application/xml'], [403, 'application/json'], [429, 'text/html'], [503, 'text/html']]) assert.equal((await go(async () => res(s, t))).status, s); assert.equal((await go(async () => res(403, 'text/html'), {})).status, 403, 'nobody signed in: a refusal is a refusal'); assert.equal(carried, 2);
  await assert.rejects(eitherWay(async () => { throw new Error('relay'); }, async () => { throw new Error('off'); })('https://archive.org/'), /off/);
});
test('the relay is asked for archive.org and nothing else', async () => {
  for (const u of ['https://archive.org/x', 'https://s3.us.archive.org/x', 'https://ia800100.us.archive.org/x']) assert.ok(goesToArchive(u), u);
  for (const u of ['http://archive.org/', 'https://archive.org:444/', 'https://archive.org.evil.example/', 'https://evilarchive.org/', 'https://example.com/', 'x']) { assert.ok(!goesToArchive(u), u); await assert.rejects(relayFetch('ws://127.0.0.1:1', u), /only archive\.org/); }
});
