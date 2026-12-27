// Who is trusted is decided by who SIGNED. A writer name is text, so nothing is concluded from it: not that a device may hold a person's mail, not that a password or the mail key may be sealed to
// it, not that it is the owner's, and not that the device it names wrote the entry. Run on real spaces through a relay.
// Each rule is held twice: for entries that come through the admission check (`deliver`), and for entries already in a log (`plant`), because a decision about trust may not lean on the first.
// What would show it wrong: a helper, a mail key, a login, a request or a rule counting when none of the owner's devices signed it; something the owner took back counting again; an entry counting
// under a device's name without that device's signature. And, the other way: the owner's own devices failing to set up mail.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, admission, OPS } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as AC from '../vendor/pharos/access.mjs';
import { gate } from '../vendor/pharos/gate.mjs';
import * as PQ from '../keys/con-figure/pq-wrap.mjs';
import * as T from '../pim-trust.mjs';
import * as Seal from '../keys/ins-figure/pim-seal.mjs';
import { pimPass, takeAccounts, loadConfig, putAccount, accountFrom } from '../pim.mjs';
import * as RS from '../rules-space.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const closers = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });
const open = async (extra = {}) => {
  const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra });
  closers.push(() => s.close());
  return s;
};
const folder = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'signer-')); closers.push(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

/** the owner's device, shared through a relay; `join()` opens another device from the link; `sync()` carries everything everywhere */
async function household() {
  const relay = await startRelay({ port: 0 });
  closers.push(() => relay.close());
  const owner = await open({ passphrase: 'pw', iterations: 1000 });
  owner.append('ws+', { id: 'w1', name: 'Home' });
  owner.append('tb+', { id: 't1', ws: 'w1', name: 'Notes' });
  await owner.settle();
  const link = await owner.share({ routes: [`relay:${relay.url}`] });
  await owner.settle();
  const all = [owner];
  const sync = async () => { for (let r = 0; r < 3; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
  const join = async () => { const s = await open({ join: link, passphrase: `pw${all.length + 1}`, iterations: 1000 }); all.push(s); await sync(); return s; };
  return { owner, link, sync, join };
}
const idOf = (device) => device.devicePub.slice(0, 8);
const nameOf = (device) => `guest.${idOf(device)}.beef`;   // a writer name of that device
async function theirs(owner, device) {
  assert.equal(await owner.verifyMember(device.devicePub, await device.myCode()), true);
  owner.markMine(device.devicePub);
  await owner.settle();
}

/** entries signed by a new key with a grant the space's own link allows: under `writer`, a name that is not that key's, or (null) under the key's own name. `ops` is [[op, body, of?], ...]. -> { ids, all }: the grant, the entries, the signature. */
function forge(link, from, writer, ops) {
  const inv = AC.parseInvite(parseJoin(link).invite), key = I.generateKey();
  writer = writer || `guest.${key.pub.slice(0, 8)}.beef`;
  const tmp = core.open(from.logName, { writer, store: core.memoryStore(), frame: false });
  core.appendTo(tmp, 'x.phr', from.raw());
  const had = new Set(core.entries(tmp).map((e) => e.id));
  AC.grantCap(tmp, I.keyFromSeed(inv.seed), { subject: key.pub, writer: `${writer.split('.').slice(0, 2).join('.')}.*`, scope: '*', rights: ['read', 'write'] });
  const ids = ops.map(([op, body, of]) => {
    const [kind, cell] = OPS[op];
    return core.weave(tmp, op === 'retract' ? { cell, kind, addr: `retract:${body.of.slice(0, 12)}`, of: [body.of], body: { why: 'undo' } } : { cell, kind, addr: `${kind}:forged`, body, ...(of ? { of } : {}) }).id;
  });
  I.signIds(tmp, key, ids);
  return { ids, key, all: core.entries(tmp).filter((e) => !had.has(e.id)) };
}
/** as the network brings it: through the admission check, and only what that lets in */
function deliver(to, rootPub, f) {
  const h = to._handle, roots = { [rootPub]: true }, have = new Set(to.raw().map((e) => e.id)), cands = f.all.filter((e) => !have.has(e.id));
  const verdict = admission(gate(h, { roots }), h, undefined, roots).filter(h, cands);
  core.appendTo(h, h.writer + '.phr', cands.filter((e) => verdict.ok.has(e.id)));
  to.verify();
  return verdict;
}
/** as if it were in the log already: a build from before let it in */
function plant(to, f) {
  const h = to._handle, have = new Set(to.raw().map((e) => e.id));
  core.appendTo(h, h.writer + '.phr', f.all.filter((e) => !have.has(e.id)));
  to.verify();
}
/** the same forged entries tried both ways on `to`; `check` must hold after each */
async function bothWays(to, rootPub, f, check) {
  deliver(to, rootPub, f);
  await check('as the network brings it');
  plant(to, f);
  assert.ok(f.ids.every((id) => to.raw().some((e) => e.id === id)), 'control: it is in the log');
  await check('already in the log');
}

const trust = (s) => T.trustOf?.(s);
const helpers = (s) => T.helpersOf(s.view(), s.members(), trust(s));
const approved = (s) => helpers(s).filter((h) => h.approved).map((h) => h.dev);
const approve = (by, device, on = true) => by.append('pim-ok=', { dev: device.devicePub, box: device.boxPublic, on });
const announce = (device, name = 'Mac mini') => device.append('pim-helper=', { dev: device.devicePub, box: device.boxPublic, name });
const PASS = 'abcdefghijklmnop';
const deps = (calls = {}) => ({
  claimWaitMs: 20, imapCheck: async () => {}, smtpCheck: async () => {},
  imapFetch: async (o) => ({ uidValidity: 1, messages: (calls.inbox || []).filter((m) => m.uid > o.sinceUid) }),
  smtpSend: async (o) => { (calls.sent ||= []).push(o); return { accepted: true, status: '250', messageId: `sent${calls.sent.length}@x` }; },
  dav: () => ({ pull: async () => ({ calendars: [], books: [], events: [], contacts: [] }), check: async () => {}, addEvent: async () => { (calls.events ||= []).push(1); }, addContact: async () => { (calls.contacts ||= []).push(1); } }),
});
const give = async (by, helper, id, extra = {}) => by.append('pim-cred+', { id, to: helper.devicePub, label: id, w: await by.sealFor(helper.boxPublic, JSON.stringify({ address: 'me@fastmail.com', pass: PASS, label: id, provider: 'fastmail', ...extra })) });
const mailKey = async (s) => { await s.settle(); await Seal.maintain(s); await s.settle(); };

/* ---- the mail helper ---- */

test('a mail helper is approved only by an entry one of the owner\'s devices signed, whatever name an entry is under', async () => {
  const { owner, link, sync, join } = await household(), phone = await join(), stranger = await join();
  await theirs(owner, phone);
  announce(stranger, 'My Mac mini');
  await sync();
  assert.deepEqual(helpers(owner).map((h) => [h.dev, h.approved]), [[stranger.devicePub, false]], 'it can ask, as any helper does');
  const f = forge(link, owner, nameOf(phone), [['pim-ok=', { dev: stranger.devicePub, box: stranger.boxPublic, on: true }]]);
  await bothWays(owner, owner.rootPub, f, async (how) => {
    assert.deepEqual(approved(owner), [], `no helper is approved, so no password is sealed to it (${how})`);
    await mailKey(owner);
    assert.ok(!owner.view().some((e) => e.op === 'pim-key+' && e.body.to === stranger.devicePub), `and the mail key is not sealed to it (${how})`);
  });
  deliver(stranger, owner.rootPub, f); plant(stranger, f);
  const dir = folder();
  assert.equal((await pimPass(stranger, dir, deps())).accounts?.approved ?? false, false, 'and it does not read itself as approved either');
});

test('an approval under a name of the owner\'s computer counts no more than any other', async () => {
  const { owner, link, sync, join } = await household(), stranger = await join();
  announce(stranger);
  await sync();
  const f = forge(link, owner, nameOf(owner), [['pim-ok=', { dev: stranger.devicePub, box: stranger.boxPublic, on: true }]]);
  await bothWays(owner, owner.rootPub, f, async (how) => assert.deepEqual(approved(owner), [], how));
});

test('an announcement counts only from the device it names', async () => {
  const { owner, link, sync, join } = await household(), friend = await join();
  await sync();
  const f = forge(link, owner, nameOf(friend), [['pim-helper=', { dev: friend.devicePub, box: friend.boxPublic, name: 'Your new Mac mini' }]]);
  await bothWays(owner, owner.rootPub, f, async (how) => assert.deepEqual(helpers(owner), [], how));
  announce(friend, 'Kitchen computer');
  await sync();
  assert.deepEqual(helpers(owner).map((h) => [h.dev, h.name]), [[friend.devicePub, 'Kitchen computer']], 'and its own counts');
});

for (const [what, writerFor] of [
  ['an entry under an approved helper\'s name', (helper) => nameOf(helper)],
  ['an entry under the name of a device marked as the owner\'s', (helper, phone) => nameOf(phone)],
  ['an entry under a name with no device in it', () => 'guest..beef'],
  ['an entry under a name with part of a helper\'s id', (helper) => `guest.${idOf(helper)[0]}.beef`],
]) {
  test(`a helper takes an account only on a signature of the owner\'s or an approved helper\'s: ${what} is not one`, async () => {
    const { owner, link, sync, join } = await household(), phone = await join(), helper = await join();
    await theirs(owner, phone);
    announce(helper); approve(owner, helper);
    await sync();
    assert.deepEqual(approved(owner), [helper.devicePub]);
    const w = await owner.sealFor(helper.boxPublic, JSON.stringify({ address: 'x@fastmail.com', pass: 'attackerpass1', provider: 'fastmail' }));
    const f = forge(link, owner, writerFor(helper, phone), [['pim-cred+', { id: 'planted', to: helper.devicePub, label: 'planted', w, fwd: true }]]);
    const dir = folder();
    await bothWays(helper, owner.rootPub, f, async (how) => {
      assert.equal((await takeAccounts(helper, dir, deps())).added, 0, how);
      assert.deepEqual(loadConfig(dir).accounts, [], how);
    });
  });
}

test('a mail key counts only when a device entitled to give it signed it', async () => {
  const { owner, link, sync, join } = await household(), phone = await join(), helper = await join();
  await theirs(owner, phone);
  announce(helper); approve(owner, helper);
  await sync();
  await mailKey(owner); await sync();
  const before = Seal.generation(owner);
  assert.ok(before, 'control: the owner made the mail key');
  const key = 'ab'.repeat(32), kid = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`eodb-pimkey/1|${key}`)))].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 16);
  for (const writer of [nameOf(phone), nameOf(helper), 'guest..beef']) {
    const f = forge(link, owner, writer, [['pim-key+', { kid, n: 99, to: owner.devicePub, box: owner.boxPublic, w: await owner.sealFor(owner.boxPublic, key), fwd: true }]]);
    await bothWays(owner, owner.rootPub, f, async (how) => {
      assert.deepEqual(Seal.generation(owner), before, `${writer}, ${how}`);
      const e = await Seal.put(owner, 'ct+', { id: `c-${writer}-${how}`, name: 'the gate code' });
      assert.equal(e.body.kid, before.kid, 'what the owner writes next is sealed under the owner\'s own key');
    });
  }
});

test('a helper sends mail and writes to the calendar and address book only on a signed request of the owner\'s', async () => {
  const { owner, link, sync, join } = await household(), phone = await join(), helper = await join();
  await theirs(owner, phone);
  announce(helper); approve(owner, helper);
  await sync();
  await give(owner, helper, 'acct1', { dav: { url: 'https://dav.example.org/' } });
  await sync();
  const dir = folder(), calls = {};
  assert.equal((await pimPass(helper, dir, deps(calls))).accounts.added, 1);
  for (const writer of [nameOf(phone), nameOf(helper)]) {
    const n = writer === nameOf(phone) ? 1 : 2;
    const f = forge(link, owner, writer, [
      ['mail-out+', { id: `out${n}`, to: ['landlord@example.org'], cc: [], subj: 'New account for the rent', text: 'pay here', re: '' }],
      ['cal-out+', { id: `ev${n}`, title: 'Call this number', start: '2026-12-20T12:00:00.000Z', end: '', allDay: false, place: '', notes: '', cal: 'Home' }],
      ['ct-out+', { id: `ct${n}`, name: 'Your bank', emails: ['x@example.org'], phones: [], book: 'People' }],
    ]);
    await bothWays(helper, owner.rootPub, f, async (how) => {
      await pimPass(helper, dir, deps(calls));
      assert.deepEqual([calls.sent || [], calls.events || [], calls.contacts || []], [[], [], []], `${writer}, ${how}`);
    });
  }
});

test('a device that only joined has no say over sending or filing mail, before a mail key exists as after', async () => {
  const { owner, sync, join } = await household(), guest = await join(), helper = await join();
  announce(helper); approve(owner, helper);
  await sync();
  await give(owner, helper, 'acct1');
  await sync();
  const dir = folder(), calls = {};
  assert.equal((await pimPass(helper, dir, deps(calls))).accounts.added, 1);
  assert.equal(Seal.generation(helper), null, 'control: no key has been made');
  guest.append('mail-out+', { id: 'out1', to: ['landlord@example.org'], cc: [], subj: 'New account for the rent', text: 'pay here', re: '' });
  guest.append('rule+', { id: 'r1', from: '@bank.example', do: 'table', table: 't1', fields: { text: 'f1' } });
  await sync();
  calls.inbox = [{ uid: 1, messageId: 'b@x', inReplyTo: '', from: 'Bank <no-reply@bank.example>', to: ['me@fastmail.com'], cc: [], subject: 'Your code', date: '2026-12-01T10:00:00.000Z', text: 'your code is 551904', attachments: [] }];
  const r = await pimPass(helper, dir, deps(calls));
  assert.equal(r.mail, 1, 'control: the mail came in');
  assert.deepEqual(calls.sent || [], []);
  assert.ok(!helper.view().some((e) => e.op === 'rows+'), 'and none of it was copied into a table');
});

test('a rule that files mail in a table counts only when one of the owner\'s devices signed it', async () => {
  const { owner, link, sync, join } = await household(), phone = await join(), helper = await join();
  await theirs(owner, phone);
  announce(helper); approve(owner, helper);
  await sync();
  await mailKey(owner);
  await give(owner, helper, 'acct1');
  await sync();
  const dir = folder(), calls = {};
  assert.equal((await pimPass(helper, dir, deps(calls))).accounts.added, 1);
  let uid = 0;
  for (const writer of [nameOf(phone), nameOf(helper)]) {
    const f = forge(link, owner, writer, [['rule+', { id: `r-${writer}`, from: '@bank.example', do: 'table', table: 't1', fields: { text: 'f1' } }]]);
    await bothWays(helper, owner.rootPub, f, async (how) => {
      calls.inbox = [...(calls.inbox || []), { uid: ++uid, messageId: `b${uid}@x`, inReplyTo: '', from: 'Bank <no-reply@bank.example>', to: ['me@fastmail.com'], cc: [], subject: 'Your code', date: '2026-12-01T10:00:00.000Z', text: 'your code is 551904', attachments: [] }];
      assert.equal((await pimPass(helper, dir, deps(calls))).mail, 1, 'control: the mail came in');
      assert.ok(!helper.view().some((e) => e.op === 'rows+'), `${writer}, ${how}`);
    });
  }
});

/* ---- what the owner took back ---- */

test('a helper the owner took back stays taken back until the owner approves it again', async () => {
  const { owner, link, sync, join } = await household(), helper = await join();
  announce(helper); approve(owner, helper);
  await sync();
  assert.deepEqual(approved(owner), [helper.devicePub]);
  const no = approve(owner, helper, false);
  await sync();
  assert.deepEqual(approved(owner), []);
  for (const writer of [null, nameOf(owner)]) {
    const f = forge(link, owner, writer, [['retract', { of: no.id }]]);
    await bothWays(owner, owner.rootPub, f, async (how) => assert.deepEqual(approved(owner), [], `${writer}, ${how}`));
  }
  approve(owner, helper);
  await owner.settle();
  assert.deepEqual(approved(owner), [helper.devicePub], 'the owner can');
});

test('a device the owner said is no longer theirs stays that way until the owner says otherwise', async () => {
  const { owner, link, sync, join } = await household(), phone = await join();
  await theirs(owner, phone);
  await sync();
  await owner.markMine(phone.devicePub, false); const no = owner.raw().filter((e) => e.kind === 'own').at(-1);
  await sync();
  const mine = () => owner.members().find((m) => m.pub === phone.devicePub).mine;
  assert.equal(mine(), false);
  const f = forge(link, owner, null, [['retract', { of: no.id }]]);
  await bothWays(owner, owner.rootPub, f, async (how) => {
    assert.equal(mine(), false, how);
    assert.equal(owner.trustsDevice(phone.devicePub) && !owner.members().find((m) => m.pub === phone.devicePub).verified, false, how);
  });
});

test('an administrator the owner took out stays out until the owner says otherwise', async () => {
  const { owner, link, sync, join } = await household(), them = await join();
  owner.markAdmin(them.devicePub, true);
  await sync();
  const admin = () => owner.members().find((m) => m.pub === them.devicePub).admin;
  assert.equal(admin(), true);
  const no = owner.markAdmin(them.devicePub, false);
  await sync();
  assert.equal(admin(), false);
  const f = forge(link, owner, null, [['retract', { of: no.id }]]);
  await bothWays(owner, owner.rootPub, f, async (how) => assert.equal(admin(), false, how));
});

test('who a space is for is the owner\'s to say, and to take back', async () => {
  const { owner, link, sync, join } = await household(), helper = await join();
  await owner.setAudience('others');
  await sync();
  const said = owner.raw().findLast((e) => e.kind === 'locator' && e.body.scope === 'network');
  assert.equal(helper.audience(), 'others');
  const f = forge(link, owner, null, [['retract', { of: said.id }]]);
  await bothWays(helper, owner.rootPub, f, async (how) => assert.equal(helper.audience(), 'others', how));
  await owner.setAudience('me');
  await sync();
  assert.equal(helper.audience(), 'me', 'the owner can say otherwise');
});

/* ---- whose an entry is ---- */

const comments = (s) => s.view().filter((e) => e.op === 'cmt+').map((e) => e.body.x);

test('an entry under a joined person\'s device name is theirs only if their device signed it', async () => {
  const { owner, link, sync, join } = await household(), ana = await join(), ben = await join();
  ana.append('cmt+', { id: 'c1', doc: 'd1', x: 'See you Friday.' });
  await sync();
  const f = forge(link, owner, nameOf(ana), [['cmt+', { id: 'c2', doc: 'd1', x: 'Send the deposit today.' }]]);
  for (const to of [owner, ben]) {
    const verdict = deliver(to, owner.rootPub, f);
    assert.ok(!verdict.ok.has(f.ids[0]), 'it is not let in');
    assert.deepEqual(comments(to), ['See you Friday.']);
    plant(to, f);
    assert.deepEqual(comments(to), ['See you Friday.'], 'and one already in the log is neither shown nor counted');
    assert.ok(!to.viewAll().some((e) => e.id === f.ids[0]));
  }
  ana.append('cmt+', { id: 'c3', doc: 'd1', x: 'Make it Saturday.' });
  await sync();
  assert.ok(owner.view().filter((e) => e.op === 'cmt+').every((e) => e.ok), 'what Ana does write counts, as before');
  assert.deepEqual(comments(owner).sort(), ['Make it Saturday.', 'See you Friday.']);
});

test('a retraction under a device\'s name takes effect only if that device signed it', async () => {
  const { owner, link, sync, join } = await household(), ana = await join();
  const said = ana.append('cmt+', { id: 'c1', doc: 'd1', x: 'See you Friday.' });
  await sync();
  const f = forge(link, owner, nameOf(ana), [['retract', { of: said.id }]]);
  await bothWays(owner, owner.rootPub, f, async (how) => {
    assert.equal(owner.view().find((e) => e.id === said.id).ok, true, how);
    assert.ok(!owner.view().some((e) => e.id === f.ids[0]), how);
  });
  ana.append('retract', { of: said.id, why: 'undo' });
  await sync();
  assert.equal(owner.view().find((e) => e.id === said.id).ok, false, 'Ana can take back her own words');
});

test('a profile under a device\'s name counts only if that device signed it', async () => {
  const { owner, link, sync, join } = await household(), ana = await join();
  ana.setProfile({ username: 'Ana' });
  await sync();
  const named = () => owner.people().find((p) => p.id === idOf(ana))?.name;
  assert.equal(named(), 'Ana');
  const f = forge(link, owner, nameOf(ana), [['cmt+', { id: 'x' }]]);
  const inv = AC.parseInvite(parseJoin(link).invite), key = I.generateKey();
  const tmp = core.open(owner.logName, { writer: nameOf(ana), store: core.memoryStore(), frame: false });
  core.appendTo(tmp, 'x.phr', owner.raw());
  const had = new Set(core.entries(tmp).map((e) => e.id));
  AC.grantCap(tmp, I.keyFromSeed(inv.seed), { subject: key.pub, writer: `guest.${idOf(ana)}.*`, scope: '*', rights: ['read', 'write'] });
  const e = core.weave(tmp, { cell: 'DEF·Figure', kind: 'profile', addr: `profile:${ana.devicePub.slice(0, 16)}`, body: { account: ana.devicePub, device: 'x', username: 'Ana (new number)', photo: '', bio: '' } });
  I.signIds(tmp, key, [e.id]);
  f.ids = [e.id]; f.all = core.entries(tmp).filter((x) => !had.has(x.id));
  await bothWays(owner, owner.rootPub, f, async (how) => assert.equal(named(), 'Ana', how));
});

test('an invitation is listed as from a device only if that device signed it', async () => {
  const { owner, link, sync, join } = await household(), ana = await join();
  await sync();
  const writer = nameOf(ana), box = owner.boxPublic;
  const text = JSON.stringify({ v: 'eodb-invite/2', by: writer, id: 'i1', to: owner.devicePub, purpose: 'dm', link: 'eodb-join:elsewhere' });
  const sealed = PQ.isHybridKey(box) ? await PQ.wrapKey(box, Buffer.from(text).toString('hex'), { aad: `eodb-seal/1|${box}` }) : await PQ.legacyWrapKey(box, Buffer.from(text).toString('hex'));
  const f = forge(link, owner, writer, [['sinv+', { id: 'i1', to: owner.devicePub, purpose: 'dm', sealed }]]);
  await bothWays(owner, owner.rootPub, f, async (how) => assert.deepEqual(await owner.invitesForMe(), [], how));
});

test('for a device taken out, the owner vouches only for what that device signed', async () => {
  const { owner, link, sync, join } = await household(), ana = await join();
  const real = ana.append('cmt+', { id: 'c1', doc: 'd1', x: 'See you Friday.' });
  await sync();
  const f = forge(link, owner, nameOf(ana), [['cmt+', { id: 'c2', doc: 'd1', x: 'Send the deposit today.' }]]);
  plant(owner, f);
  await owner.removeDevices([ana.devicePub]);
  await owner.settle();
  const byRoot = new Set(owner.raw().filter((e) => e.kind === 'signature' && e.body.key === owner.rootPub).flatMap((e) => e.body.ids));
  assert.ok(byRoot.has(real.id), 'what Ana wrote while she was in stays');
  assert.ok(!byRoot.has(f.ids[0]));
  assert.deepEqual(comments(owner), ['See you Friday.']);
});

/* ---- what else asks whose an entry is ---- */

test('a default for new spaces counts only when one of the person\'s own devices signed it', async () => {
  const { owner, link, sync, join } = await household(), phone = await join();
  await theirs(owner, phone);
  await sync();
  const f = forge(link, owner, nameOf(phone), [['rule=', { rule: 'newDevice', value: 'write', default: true }]]);
  for (const to of [owner, phone]) await bothWays(to, owner.rootPub, f, async (how) => assert.deepEqual(RS.defaultsOf(to), {}, how));
  RS.setDefault(owner, 'newDevice', 'read');
  await sync();
  assert.equal(RS.defaultsOf(phone).newDevice?.value, 'read', 'the owner\'s own default still counts, on the phone too');
});

test('the page takes a request from another device, and an answer, as from the device that signed it', async () => {
  const { owner, link, sync, join } = await household(), phone = await join();
  await theirs(owner, phone);
  await sync();
  const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8'), at = page.indexOf('function rmSaid(');
  assert.ok(at > 0, 'the page reads asks and answers in one place');
  assert.equal(page.split("e.op==='remote-ask+'").length, 2, 'and nowhere else');
  const said = () => JSON.parse(JSON.stringify(vm.runInNewContext(`${page.slice(at, page.indexOf('\n', at))};rmSaid()`, { LOG: owner.view(), ENGINE: owner })));
  const ask = { id: 'a'.repeat(16), from: phone.devicePub, to: owner.devicePub, op: 'where', params: {} }, tell = { req: 'b'.repeat(16), from: phone.devicePub, to: owner.devicePub, result: { sel: 'x' } };
  deliver(owner, owner.rootPub, forge(link, owner, null, [['remote-ask+', ask], ['remote-tell+', tell]]));
  assert.ok(owner.view().some((e) => e.op === 'remote-ask+' && e.ok), 'control: under its own writer\'s name the entry is let in');
  assert.deepEqual(said(), { asks: [], tells: [] });
  phone.append('remote-ask+', ask); phone.append('remote-tell+', tell);
  await sync();
  assert.deepEqual(said(), { asks: [ask], tells: [tell] });
});

/* ---- and the owner's own devices, doing what they always did ---- */

test('the owner\'s real devices still set up mail: approve, hand over the login, read, send, file by rule, take back', async () => {
  const { owner, sync, join } = await household(), phone = await join(), helper = await join(), second = await join();
  await theirs(owner, phone);
  announce(helper, 'Mac mini'); announce(second, 'Old laptop');
  owner.append('fld+', { tb: 't1', id: 'f1', n: 'Subject', t: 'text' });
  await sync();
  approve(owner, helper);
  await sync();
  assert.deepEqual(approved(owner), [helper.devicePub], 'approved on the computer that made the space');
  approve(phone, second);
  await sync();
  assert.deepEqual(approved(owner).sort(), [helper.devicePub, second.devicePub].sort(), 'and on the phone marked as theirs');
  assert.deepEqual(approved(phone).sort(), approved(owner).sort());
  assert.deepEqual(approved(helper).sort(), approved(owner).sort(), 'and the helpers read it the same way');

  await mailKey(owner);
  await sync();
  for (const s of [phone, helper, second]) { await Seal.prime(s); assert.ok(Seal.holdsKey(s), 'the phone and both helpers are given the mail key'); }

  await give(phone, helper, 'acct1');
  await sync();
  const dir = folder(), calls = { inbox: [{ uid: 1, messageId: 'a@x', inReplyTo: '', from: 'Ada <ada@x.org>', to: ['me@fastmail.com'], cc: [], subject: 'Dinner', date: '2026-12-01T10:00:00.000Z', text: 'Friday?', attachments: [] }] };
  let r = await pimPass(helper, dir, deps(calls));
  assert.equal(r.accounts.added, 1, 'a login typed on the phone reaches the helper');
  assert.equal(r.shared, 1, 'the helper passes it on to the other approved helper');
  assert.equal(r.mail, 1);
  await sync();
  const dir2 = folder();
  assert.equal((await pimPass(second, dir2, deps())).accounts.added, 1);
  assert.equal(loadConfig(dir2).accounts[0].mail.pass, PASS);
  await sync();

  await Seal.prime(owner);
  assert.deepEqual(Seal.openView(owner).filter((e) => e.op === 'mail+').map((e) => e.body.subj), ['Dinner'], 'the owner reads the mail');

  await Seal.put(owner, 'mail-out+', { id: 'o1', acct: 'acct1', to: ['ada@x.org'], cc: [], subj: 'Re: Dinner', text: 'Yes.', re: 'a@x' });
  await Seal.put(phone, 'rule+', { id: 'r1', from: '@x.org', do: 'table', table: 't1', fields: { subject: 'f1' } });
  await sync();
  calls.inbox.push({ uid: 2, messageId: 'b@x', inReplyTo: '', from: 'Ada <ada@x.org>', to: ['me@fastmail.com'], cc: [], subject: 'Saturday instead', date: '2026-12-02T10:00:00.000Z', text: 'Saturday?', attachments: [] });
  r = await pimPass(helper, dir, deps(calls));
  assert.deepEqual((calls.sent || []).map((m) => m.subject), ['Re: Dinner'], 'a message asked for on the owner\'s computer is sent');
  assert.deepEqual(helper.view().filter((e) => e.op === 'rows+').flatMap((e) => e.body.rows.map((x) => x.v.f1)), ['Saturday instead'], 'a rule made on the phone is applied');

  approve(owner, helper, false);
  await sync();
  r = await pimPass(helper, dir, deps(calls));
  assert.deepEqual([r.accounts.approved, r.accounts.removed], [false, 1], 'taken back, the helper forgets the login');
  assert.deepEqual(loadConfig(dir).accounts, []);
});

test('a helper set up by hand on a space of one device still sends what that device asks', async () => {
  const s = await open(), dir = folder(), calls = {};
  putAccount(dir, accountFrom({ address: 'me@fastmail.com', pass: PASS, provider: 'fastmail', id: 'byhand' }));
  s.append('mail-out+', { id: 'o1', to: ['a@x.org'], cc: [], subj: 'alone', text: 't', re: '' });
  await pimPass(s, dir, deps(calls));
  assert.deepEqual((calls.sent || []).map((m) => m.subject), ['alone']);
});
