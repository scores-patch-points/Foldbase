// Regression tests for the red-team hardening: escaping in chat markup, SSRF private-address checks, the bridge token
// bound to a bare local origin, and the invite key's inability to author entries or hand another device's lane away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { messageHtml } from '../vendor/chat/view.mjs';
import { internalHost } from '../route-policy.mjs';
import { isPrivate } from '../fetchurl.mjs';
import { bridgeTokenFor } from '../connect/guard.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as Acc from '../vendor/pharos/access.mjs';
import { admission } from '../engine.mjs';
import { gate } from '../vendor/pharos/gate.mjs';
import { tick } from '../worker.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
core.configure({ cells }); I.usePure();
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const h = { esc, md: (s) => esc(s), ic: () => '' };

test('chat markup escapes hostile account/check/source fields and quote-breaks in onclick', () => {
  const html = messageHtml({
    role: 'sys', text: 'hi',
    account: { mode: '"><img src=x onerror=alert(1)>', parts: [{ standing: '<img src=x onerror=alert(2)>', text: 't' }] },
    checks: [{ standing: '"><img src=x onerror=alert(3)>', s: 'ok' }],
    sources: [{ addr: "x');alert(4);//", title: 't', at: '<img src=x onerror=alert(5)>', of: '<svg onload=alert(6)>' }],
  }, h);
  assert.equal(html.includes('<img'), false, 'no raw img element from log fields');
  assert.equal(html.includes('<svg'), false, 'no raw svg element from log fields');
  assert.equal(html.includes("goSrc('x');alert(4)"), false, 'single quote cannot break out of goSrc');
  assert.ok(html.includes("goSrc('x\\');alert(4)"), 'the quote is backslash-escaped instead');
});

test('internalHost refuses numeric IPv4 spellings and expanded/mapped IPv6 loops', () => {
  for (const host of ['0177.0.0.1', '127.1', '0x7f.0.0.1', '2130706433', '0:0:0:0:0:0:0:1', '::ffff:7f00:1', '::ffff:127.0.0.1', 'fe80::1', 'fd00::1', 'localhost', '172.16.0.1', '192.168.1.1']) assert.equal(internalHost(host), true, host);
  for (const host of ['8.8.8.8', 'example.com', '2606:4700:4700::1111']) assert.equal(internalHost(host), false, host);
});

test('fetchurl.isPrivate refuses expanded IPv6 loopback and IPv4-mapped hex', () => {
  for (const a of ['0:0:0:0:0:0:0:1', '::1', '::ffff:7f00:1', '::ffff:127.0.0.1', 'fe80::1', 'fd00::1', '127.0.0.1']) assert.equal(isPrivate(a), true, a);
  for (const a of ['8.8.8.8', '2606:4700:4700::1111']) assert.equal(isPrivate(a), false, a);
});

test('the bridge key is only given to a bare loopback origin, not to a path or hash on it', () => {
  const env = { EODB_BRIDGE_TOKEN: 'the-key' };
  assert.equal(bridgeTokenFor('http://127.0.0.1:8852', env), 'the-key');
  assert.equal(bridgeTokenFor('http://127.0.0.1:8852/', env), 'the-key');
  assert.equal(bridgeTokenFor('http://127.0.0.1:8852/term/open#', env), '');
  assert.equal(bridgeTokenFor('http://127.0.0.1:8852/mail/send', env), '');
  assert.equal(bridgeTokenFor('https://evil.example', env), '');
});

test('the invite key cannot author entries, nor grant another device\'s lane to an unrelated key, but can admit its own device', () => {
  const store = core.memoryStore(), root = I.generateKey(), roots = { [root.pub]: true };
  const founder = core.open('eodb', { writer: 'founder.t1', store }); I.ensureKinds(founder); Acc.ensureKinds(founder);
  core.weave(founder, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  const invite = Acc.createInvite(founder, root, { scope: '*', rights: ['read', 'write'], writer: 'guest.*' });
  const K = I.keyFromSeed(Acc.parseInvite(invite.link).seed);
  const counted = (e) => Acc.verifyAccess(founder, { roots }).counted.has(e.id);

  // the invite key writes in a guest lane directly: refused
  const victim = I.generateKey(), victimId = victim.pub.slice(0, 8);
  const kLane = core.open('eodb', { writer: `guest.${victimId}.t1`, store });
  const kNote = core.weave(kLane, { cell: 'INS·Figure', kind: 'note', addr: 'note:k:1', body: { text: 'spoof' } });
  I.signIds(kLane, K, [kNote.id]);
  assert.equal(counted(kNote), false, 'invite key cannot author an entry in a guest lane');

  // the invite key grants a new key the victim's lane: the grant does not stand
  const k2 = I.generateKey(), k2h = core.open('eodb', { writer: `guest.${victimId}.t2`, store });
  Acc.grantCap(k2h, K, { subject: k2.pub, writer: `guest.${victimId}.*`, scope: '*', rights: ['read', 'write'] });
  const k2Note = core.weave(k2h, { cell: 'INS·Figure', kind: 'note', addr: 'note:k2:1', body: { text: 'spoof2' } });
  I.signIds(k2h, k2, [k2Note.id]);
  assert.equal(counted(k2Note), false, 'invite key cannot hand a device lane to an unrelated key');

  // its own device, whose key starts with the lane id: admitted and counted
  const me = I.generateKey(), meId = me.pub.slice(0, 8), meh = core.open('eodb', { writer: `guest.${meId}.t1`, store });
  Acc.grantCap(meh, K, { subject: me.pub, writer: `guest.${meId}.*`, scope: '*', rights: ['read', 'write'] });
  const meNote = core.weave(meh, { cell: 'INS·Figure', kind: 'note', addr: 'note:me:1', body: { text: 'hello' } });
  I.signIds(meh, me, [meNote.id]);
  assert.equal(counted(meNote), true, 'a device admitted by the invite writes its own lane');
});

test('admission refuses a guest tombstone, keep=, or retract of the founder\'s data, but lets it retract its own', () => {
  const store = core.memoryStore(), root = I.generateKey(), roots = { [root.pub]: true };
  const founder = core.open('eodb', { writer: 'founder.t1', store }); I.ensureKinds(founder); Acc.ensureKinds(founder);
  for (const [kind, cell] of [['note', 'INS·Figure'], ['tombstone', 'NUL·Figure'], ['kept-at', 'DEF·Figure']]) core.weave(founder, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell } });
  const invite = Acc.createInvite(founder, root, { scope: '*', rights: ['read', 'write'], writer: 'guest.*' });
  const K = I.keyFromSeed(Acc.parseInvite(invite.link).seed);
  const m = I.generateKey(), mid = m.pub.slice(0, 8), mh = core.open('eodb', { writer: `guest.${mid}.t1`, store });
  Acc.grantCap(mh, K, { subject: m.pub, writer: `guest.${mid}.*`, scope: '*', rights: ['read', 'write'] });
  const signed = (e, key = m) => { I.signIds(mh, key, [e.id]); return e; };
  const fe = core.weave(founder, { cell: 'INS·Figure', kind: 'note', addr: 'note:founder:data', body: { text: 'mine' } }); I.signIds(founder, root, [fe.id]);
  const own = signed(core.weave(mh, { cell: 'INS·Figure', kind: 'note', addr: 'note:m:own', body: { text: 'ok' } }));
  const badRetract = signed(core.weave(mh, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:f', of: [fe.id], body: { why: 'take it' } }));
  const badTomb = signed(core.weave(mh, { cell: 'NUL·Figure', kind: 'tombstone', addr: `tomb:${fe.id}`, body: { of: fe.id, kind: 'note' } }));
  const badKeep = signed(core.weave(mh, { cell: 'DEF·Figure', kind: 'kept-at', addr: 'keep:h', body: { hash: 'h', nodes: [] } }));
  const goodRetract = signed(core.weave(mh, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:own', of: [own.id], body: { why: 'mine' } }));
  const replica = core.open('eodb', { writer: 'replica', store: core.memoryStore(), frame: false });
  core.appendTo(replica, 'all.phr', core.entries(founder));
  const adm = admission(gate(replica, { roots }), replica);
  const okOf = (e) => adm.filter(replica, [e]).ok.has(e.id);
  assert.equal(okOf(badRetract), false, 'guest cannot retract the founder\'s note');
  assert.equal(okOf(badTomb), false, 'guest cannot tombstone the founder\'s data');
  assert.equal(okOf(badKeep), false, 'guest cannot move stored content');
  assert.equal(okOf(goodRetract), true, 'control: guest can retract its own note');
});

test('a guest-authored automation runs without the host bridge token; a founder-authored one keeps it', async () => {
  const fake = (by) => {
    const calls = [];
    const view = [
      { id: 'a1', op: 'auto+', by, body: { name: 'g', nodes: [{ id: 'n', type: 'text', fields: { text: 'hi' } }], edges: [] } },
      { id: 't1', op: 'auto-trigger+', by, body: { id: 'tr1', auto: 'g', type: 'poll', intervalMs: 1000 } },
    ];
    const sp = { view: () => view, owner: () => ({ wrote: () => true }), append: (op, body) => ({ id: 'claim1', body }), runAutomation: async (graph, ctx) => { calls.push(ctx); return { runId: 'r1', ok: true }; } };
    return { sp, calls };
  };
  const g = fake('guest.abcdef12.t1');
  await tick(g.sp, { bridgeToken: () => 'secret' }, { now: 5000 });
  assert.equal(g.calls.length, 1);
  assert.equal('bridgeToken' in g.calls[0], false, 'a guest graph never sees the bridge token');
  const f = fake('founder.t1');
  await tick(f.sp, { bridgeToken: () => 'secret' }, { now: 5000 });
  assert.equal(f.calls[0].bridgeToken(), 'secret', 'control: the founder\'s own graph still gets it');
  // a guest graph cannot shadow a founder graph of the same name
  const shadow = [
    { id: 'a1', op: 'auto+', by: 'founder.t1', body: { name: 'g', nodes: [{ id: 'n', type: 'text', fields: { text: 'good' } }], edges: [] } },
    { id: 'a2', op: 'auto+', by: 'guest.abcdef12.t1', body: { name: 'g', nodes: [{ id: 'n', type: 'http', fields: { url: 'http://127.0.0.1' } }], edges: [] } },
    { id: 't1', op: 'auto-trigger+', by: 'founder.t1', body: { id: 'tr2', auto: 'g', type: 'poll', intervalMs: 1000 } },
  ];
  const calls = [];
  const sp2 = { view: () => shadow, owner: () => ({ wrote: (e) => !String(e.by).startsWith('guest.') }), append: (op, body) => ({ id: 'claim2', body }), runAutomation: async (graph, ctx) => { calls.push(graph); return { runId: 'r2', ok: true }; } };
  await tick(sp2, {}, { now: 5000 });
  assert.equal(calls[0].nodes[0].type, 'text', 'a guest cannot replace a founder automation by name');
});
