// A website and a blank form on IPFS (public-ipfs.mjs, site-publish.mjs), with a stand-in for the IPFS program. The real one, on the public network: e2e/public-ipfs.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { publicIpfs } from '../public-ipfs.mjs';
import { blank, connectIpfs, disconnect, domainOn, endForm, formAt, places, putForm, publishSite } from '../site-publish.mjs';

/** the few calls it uses, over a map of paths */
async function standIn() {
  const files = new Map(), keys = new Map(), said = new Map(), log = [];
  const s = http.createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x'), a = u.searchParams.getAll('arg'), cmd = u.pathname.slice('/api/v0/'.length), body = Buffer.concat(await q.toArray()); log.push(cmd);
    const ok = (o) => r.end(o === undefined ? '' : JSON.stringify(o)), under = (p) => [...files.keys()].filter((k) => k === p || k.startsWith(p + '/'));
    if (q.headers.authorization !== 'Bearer w') { r.statusCode = 403; return r.end('{}'); }
    if (cmd === 'key/list') return ok({ Keys: [...keys].map(([Name, Id]) => ({ Name, Id })) });
    if (cmd === 'key/import') { const id = 'k51' + crypto.createHash('sha256').update(/-----BEGIN[\s\S]*END PRIVATE KEY-----/.exec(body.toString())[0]).digest('hex').slice(0, 40); keys.set(a[0], id); return ok({ Name: a[0], Id: id }); }
    if (cmd === 'key/rm') { keys.delete(a[0]); return ok({}); }
    if (cmd === 'files/write') { files.set(a[0], body.toString().split('\r\n\r\n')[1].split('\r\n--')[0]); return ok(); }
    if (cmd === 'files/rm') { under(a[0]).forEach((k) => files.delete(k)); return ok(); }
    if (cmd === 'files/mv') { for (const k of under(a[0])) { files.set(a[1] + k.slice(a[0].length), files.get(k)); files.delete(k); } return ok(); }
    if (cmd === 'files/stat') return ok({ Hash: 'bafy' + crypto.createHash('sha256').update(JSON.stringify(under(a[0]).map((k) => [k, files.get(k)]))).digest('hex') });
    if (cmd === 'name/publish') { said.set(u.searchParams.get('key'), a[0]); return ok({}); } ok({});
  });
  await new Promise((d) => s.listen(0, '127.0.0.1', d)); after(() => s.close()); return { files, keys, said, log, api: `http://127.0.0.1:${s.address().port}` };
}
const secret = 'a'.repeat(64);

test('a site is put whole under one lasting name, what left it is gone, and ending it forgets the key', async () => {
  const k = await standIn(), p = publicIpfs({ api: k.api, word: 'w' }), name = await p.name(secret);
  const one = await p.put(secret, [{ path: 'index.html', text: 'one' }, { path: 'old.html', text: 'x' }]), two = await p.put(secret, [{ path: 'index.html', text: 'two' }]);
  assert.equal(one.name, name); assert.equal(two.name, name); assert.notEqual(one.cid, two.cid); assert.deepEqual([...k.files.values()], ['two']); assert.equal([...k.said.values()][0], `/ipfs/${two.cid}`);
  assert.notEqual(await p.name('b'.repeat(64)), name); await p.end(secret); assert.equal(k.files.size, 0); assert.equal(k.keys.size, 1);
});
test('a path that leaves its folder, a bad secret and an empty site are refused', async () => {
  const k = await standIn(), p = publicIpfs({ api: k.api, word: 'w' });
  for (const path of ['../x', 'a/b', '..', '', '.']) await assert.rejects(p.put(secret, [{ path, text: 'x' }]), /not a website/); await assert.rejects(p.put(secret, []), /not a website/); await assert.rejects(p.put('no', [{ path: 'a', text: 'x' }]), /secret/); assert.equal(k.files.size, 0);
});

const host = (p) => ({ site: async (s, f) => (f ? p.put(s, f) : { name: await p.name(s) }), siteEnd: async (s) => { await p.end(s); return {}; } });
const none = async (t) => t.map(() => []), save = async () => {};
test('the website goes to IPFS with no account, never takes the domain, and is taken back on disconnect', async () => {
  const k = await standIn(), ipfs = host(publicIpfs({ api: k.api, word: 'w' })), st = blank(); await connectIpfs(st, { save, ipfs });
  assert.equal(k.said.size, 0, 'connecting publishes nothing'); assert.equal(domainOn(st), ''); const at = places(st, 'garden.example'); assert.match(at.each[0].address, /^https:\/\/k51[0-9a-f]+\.ipns\.dweb\.link\/$/); assert.deepEqual(at.mirrors, [at.each[0].address]);
  const r = await publishSite(st, [], { save, ipfs, judge: none, gone: true, who: { owns: () => true } }); assert.ok(r.ok, JSON.stringify(r)); assert.ok([...k.files.keys()].some((f) => f.endsWith('/signed-site.json')));
  await disconnect(st, 'ipfs', { save, ipfs }); assert.equal(k.files.size, 0); assert.equal(st.hosts.ipfs, undefined);
  const no = blank(); await assert.rejects(connectIpfs(no, { save, ipfs: null }), /desktop app/); assert.equal(no.hosts.ipfs, undefined);
});
test('a blank form keeps its address when it is put up again, and ending it takes it back', async () => {
  const k = await standIn(), ipfs = host(publicIpfs({ api: k.api, word: 'w' })), st = blank(), a = await putForm(st, 'f1', 'one', { save, ipfs }); assert.equal(await putForm(st, 'f1', 'two', { save, ipfs }), a); assert.equal(formAt(st, 'f1'), a);
  assert.deepEqual([...k.files.values()], ['two']); await endForm(st, 'f1', { save, ipfs }); assert.equal(formAt(st, 'f1'), ''); assert.equal(k.files.size, 0);
});
