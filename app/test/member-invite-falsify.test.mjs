// "Members may add other people", as a rule the founder sets: what the code as it stands (aff4ba7) does with it, found by running it. A falsifying test, not a feature.
// The plan being tested: the founder's invite also carries `grant`; a member invites a friend. The case that would show it wrong: member A invites C, the founder removes A, and C's later
// entries still count, or C still reads what the founder writes after. Four layers, named in each test:
//   [engine]      real openSpace devices over a real relay (startRelay), driven by hand the way network-roles.test.mjs and removal.test.mjs drive them.
//   [engine+raw]  the same, plus the few things the engine has no call for, made with the vendored primitives and sent through the relay in the engine's own carrier format (so the
//                 founder's own engine takes them in, counts them and removes people): a grant right on a member's capability, a friend's capability, a friend's entries. The founder's
//                 counting, its removeDevices and its key change are the real ones. A friend here is NOT an engine device: it cannot run the engine's own key-change follow-up.
//   [access]      vendor/pharos/access.mjs and core.mjs directly, in one log as merge.test.mjs does, judged by verifyAccess and by the engine's own admission rule.
//   [access+copy] the same, with the grant changes of the engine's removeDevices copied into this file (removeLikeTheEngine): the engine-level tests run the same scenario through the real
//                 removeDevices, so a change to it that this copy does not follow turns one of them red.
// Every test asserts its positive control first (what is about to stop counting DID count, and a device that must be refused IS refused), because an earlier set of oracles here was
// vacuous: every write threw the same error on both sides. The `typed gap` tests hold the outcome the owner named as the one wanted; they fail today and are marked todo, and each
// becomes an ordinary test the day it passes. app/hyphae/MEMBER-INVITE.md says what each run showed.
// What is already pinned elsewhere, and is not repeated: a read-only link cannot make itself write and a removed device cannot grant itself back in (mirror.test.mjs, removal.test.mjs);
// a turned-off link stays off (removal.test.mjs 3); several devices open one link and all write (removals.test.mjs, device-mine.test.mjs `space(n)`, account-store.test.mjs `room(n)`),
// though none of them says out loud that this is the link admitting more than one person, and none asks what the removal of one of them does to a device that person let in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, admission, boxKeyValid } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as Acc from '../vendor/pharos/access.mjs';
import * as Car from '../vendor/pharos/carrier.mjs';
import { gate } from '../vendor/pharos/gate.mjs';
import * as N from '../net.mjs';
import * as RS from '../rules-space.mjs';
import * as PQ from '../keys/con-figure/pq-wrap.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
core.configure({ cells }); I.usePure();
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
test.after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* already closed */ } } for (const r of relays) await r.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const memo = (f) => { let p = null; return () => (p ||= f()); };

// ---- [engine] and [engine+raw]: a founder, devices that opened its link, and devices the engine has never heard of --------------------------------------------------------------------
/** what the page shows, one device's view: is the entry there and counted (`counts`), or only there (`held`)? */
const counts = (s, name) => s.view().some((e) => e.op === 'ws+' && e.body.name === name && e.ok);
const held = (s, name) => s.view().some((e) => e.op === 'ws+' && e.body.name === name);
const say = (s, name) => s.append('ws+', { id: name.replaceAll(' ', '-'), name });
const keyOf = async (s) => { const k = I.keyFromSeed(hex(await s._store.getSecret('device-seed'))); assert.equal(k.pub, s.devicePub, 'the device key read out of the test device\'s own store is its key'); return k; };
const keyId = (k) => hex(core.sha256(new TextEncoder().encode(`eodb-keyid/1|${k}`))).slice(0, 32);   // engine.mjs keyId
/** the route a device sends through, made as engine.mjs routes() makes it (names sealed, segments sealed under the key) */
const carrierFor = async (w, key) => { const sealer = N.nameSealer(key); return N.segmentCarrier(N.sealedBlobNames(Object.assign(N.httpCarrier(w.r.url, { spaceKey: key }), { routeUri: w.r.url }), sealer), await N.importKey(key), keyId(key), sealer); };
const currentKey = async (F) => JSON.parse(new TextDecoder().decode(await F._store.getSecret('share'))).key;   // the founder's own space key as it stands now (read out of the test founder's store)
/** every ws+ name in every segment this key can open on the relay */
const readNames = async (w, key) => { const c = await carrierFor(w, key), out = []; for (const n of await c.list()) { if (!Car.parseName(n)) continue; const b = await c.get(n).catch(() => null); if (b) for (const e of Car.segmentEntries(n, b).ents) if (e.body && typeof e.body.name === 'string') out.push(e.body.name); } return out; };

/** the founder F over a real relay, and `n` real devices that each opened F's one link */
async function world(n, { rules = {} } = {}) {   // `rules`: what the founder says BEFORE making the link (app/hyphae/rules.mjs); with none the link is the one this file has always tested
  const r = await startRelay({ port: 0 }); relays.push(r);
  const F = await open(); for (const [rule, value] of Object.entries(rules)) await RS.setRule(F, rule, value);
  const link = await F.share({ routes: [`relay:${r.url}`] }), joined = [];
  for (let i = 0; i < n; i++) joined.push(await open({ join: link }));
  const all = [F, ...joined], sync = async (...who) => { for (let i = 0; i < 4; i++) for (const s of who.length ? who : all) await s.syncOnce(); };
  await sync();
  const j = parseJoin(link), inv = Acc.parseInvite(j.invite);
  return { r, F, joined, link, j, inv, K: I.keyFromSeed(inv.seed), roots: { [F.rootPub]: true }, sync, caps: () => Acc.verifyAccess(F._handle, { roots: { [F.rootPub]: true } }).caps };
}
/** a device the engine has never heard of: its own key, its own lane, a store of its own. What it writes goes to the relay in the engine's own format and is judged by the founder's engine. */
function raw(w, { key = I.generateKey(), writer = `guest.${key.pub.slice(0, 8)}.t1` } = {}) {
  const h = core.open(w.F._handle.name, { writer, store: core.memoryStore(), frame: false }); core.appendTo(h, 'seed.phr', core.entries(w.F._handle));   // it holds what the founder holds, as a joined device would
  const d = {
    key, h, writer, id: key.pub.slice(0, 8),
    say(name) { const e = core.weave(h, { cell: 'INS·Figure', kind: 'ws', addr: `ws:${name}`, body: { id: name, name } }); I.signIds(h, d.key, [e.id]); return e; },
    send: async (k = w.j.key) => Car.publish(h, await carrierFor(w, k)),
    /** a box key the founder could wrap a new key to: signed by this device's key, as engine.mjs ensureBox signs it */
    boxKey: async () => {
      d.boxSecret = PQ.newBox().secret;
      const body = { device: d.key.pub, box: PQ.boxPublic(d.boxSecret) };
      body.sig = I.signBytes(d.key.priv, new TextEncoder().encode(`eodb-box/1|${h.name}|${body.device}|${body.box}`));
      assert.equal(boxKeyValid(h.name, body), true, 'the box key made here is one the engine accepts');
      core.weave(h, { cell: 'DEF·Figure', kind: 'box-key', addr: `box-key:${d.id}`, body }); return body;
    },
    /** what a device that stayed does about a key change: read it at the relay under the key it holds, and open the wrap made to it. The new key, or null when none was wrapped for this device. */
    follow: async (old) => {
      const c = await carrierFor(w, old);
      for (const n of await c.list()) { if (!Car.parseName(n)) continue; const b = await c.get(n).catch(() => null); if (!b) continue;
        for (const e of Car.segmentEntries(n, b).ents) if (e.kind === 'rekey' && e.body.from === keyId(old)) { const x = e.body.wraps[d.key.pub]; return x ? PQ.unwrapKey(d.boxSecret, x, { aad: `eodb-rekey/1|${h.name}|${e.body.from}` }) : null; } }
      throw new Error('the key change is not at the relay');
    },
  };
  return d;
}
/** a device with no grant at all: it must be refused, and what it sends must arrive (so that "refused" is the founder's answer and not a send that never happened) */
async function stranger(w) {
  const s = raw(w); s.say('stranger says'); const sent = await s.send(), got = await w.F.syncOnce();
  return { sent: sent.published, quarantined: got.quarantined, counted: counts(w.F, 'stranger says'), held: held(w.F, 'stranger says') };
}

// Q0, and the member who forwards the link. F, a member, a friend who opened the very same link, and a third device that is kept as the control; then the founder removes the member (the real removeDevices).
const forwarded = memo(async () => {
  const w = await world(3), [Mem, Fri, Keep] = w.joined, F = w.F;
  say(Mem, 'member before'); say(Fri, 'friend before'); say(Keep, 'keeper before'); await w.sync();
  const of = (s) => w.caps().filter((c) => c.subject === s.devicePub);
  const before = { member: counts(F, 'member before'), friend: counts(F, 'friend before'), keeper: counts(F, 'keeper before'), friendOnRelay: (await readNames(w, w.j.key)).includes('friend before'), devices: F.devices().length, friendListed: F.devices().some((d) => d.pub === Fri.devicePub),
    memberGrantors: of(Mem).map((c) => c.grantedBy), friendGrantors: of(Fri).map((c) => c.grantedBy), inviteGrants: w.caps().filter((c) => c.writer === 'guest.*').length, stranger: await stranger(w) };
  const removed = await F.removeDevices([Mem.devicePub]);
  say(F, 'founder after'); say(Mem, 'member after'); say(Fri, 'friend after'); say(Keep, 'keeper after'); await w.sync();
  const after = { removed, keeper: counts(F, 'keeper after'), keeperReadsFounder: counts(Keep, 'founder after'), friendOnRelay: [...await readNames(w, w.j.key), ...await readNames(w, await currentKey(F))].includes('friend after'), member: counts(F, 'member after'), friend: counts(F, 'friend after'), friendReadsFounder: counts(Fri, 'founder after'), memberReadsFounder: counts(Mem, 'founder after'),
    memberOut: Mem.report().share.removed, friendOut: Fri.report().share.removed, friendEarlier: counts(F, 'friend before') };
  return { w, Mem, Fri, before, after };
});

// Q4: a member who holds the full link adds a device of its own, with nothing but what the link gave it. `approved` is the control: a device the founder itself let in, sent the same way.
const minted = memo(async () => {
  const w = await world(1), [G] = w.joined, F = w.F, K = I.keyFromSeed(Acc.parseInvite(parseJoin(w.link).invite).seed);   // the key in the link G opened: all G is holding
  const shareRefusal = await G.share({ routes: [] }).then(() => null, (e) => e.code);
  const me = raw(w), ok = raw(w);
  Acc.grantCap(G._handle, K, { subject: me.key.pub, writer: `guest.${me.id}.*`, scope: '*', rights: ['read', 'write'] });   // G signs for a new key, with the key in its link
  const root = I.keyFromSeed(hex(await F._store.getSecret('root-seed')));
  Acc.grantCap(F._handle, root, { subject: ok.key.pub, writer: `guest.${ok.id}.*`, scope: '*', rights: ['read', 'write'] });   // the founder approving a device by hand: the engine has no call for it, either
  me.say('minted says'); ok.say('approved says'); await me.send(); await ok.send(); await w.sync();
  const listed = F.devices().find((d) => d.pub === me.key.pub);
  return { w, shareRefusal, approved: counts(F, 'approved says'), minted: counts(F, 'minted says'), mintedOnRelay: (await readNames(w, w.j.key)).includes('minted says'), listed: !!listed, listedReady: listed ? listed.ready : null, stranger: await stranger(w) };
});

// The same two scenes with the founder's rule on ("only I add people", app/hyphae/rules.mjs). The link then carries read only: the key in it cannot sign a write, so the second person and the made-up device are refused.
// The people who arrive are driven by a MODIFIED CLIENT (the engine's READ_ONLY check bypassed: weave under the device's own name, sign with its own key, send), because that is what a link holder can do.
const sendAs = async (w, D, name) => { const e = core.weave(D._handle, { cell: 'INS·Figure', kind: 'ws', addr: `ws:${name}`, body: { id: name.replaceAll(' ', '-'), name } }); I.signIds(D._handle, await keyOf(D), [e.id]); return (await Car.publish(D._handle, await carrierFor(w, w.j.key))).published; };
const forwardedRule = memo(async () => {
  const w = await world(2, { rules: { add: 'founder' } }), [Mem, Fri] = w.joined, F = w.F;
  await RS.letIn(F, Mem.devicePub); await w.sync();   // the founder says yes to the first person: the one the link was made for
  say(Mem, 'member before'); const friendSent = await sendAs(w, Fri, 'friend before'); await w.sync();
  return { w, Mem, Fri, before: { member: counts(F, 'member before'), friend: counts(F, 'friend before'), friendSent, friendOnRelay: (await readNames(w, w.j.key)).includes('friend before'), memberWrites: Mem.mirror === false, friendWrites: Fri.mirror === false, linkRights: w.inv.rights, stranger: await stranger(w) } };
});
const mintedRule = memo(async () => {
  const w = await world(1, { rules: { add: 'founder' } }), [G] = w.joined, F = w.F, K = I.keyFromSeed(Acc.parseInvite(parseJoin(w.link).invite).seed);
  const shareRefusal = await G.share({ routes: [] }).then(() => null, (e) => e.code);
  const me = raw(w), ok = raw(w);
  Acc.grantCap(G._handle, K, { subject: me.key.pub, writer: `guest.${me.id}.*`, scope: '*', rights: ['read', 'write'] });   // G signs for a new key, with the key in its link
  await Car.publish(G._handle, await carrierFor(w, w.j.key));   // G is a device that may only look, so its own sync is not relied on to send it
  const root = I.keyFromSeed(hex(await F._store.getSecret('root-seed')));
  Acc.grantCap(F._handle, root, { subject: ok.key.pub, writer: `guest.${ok.id}.*`, scope: '*', rights: ['read', 'write'] });   // the founder approving a device by hand
  me.say('minted says'); ok.say('approved says'); await me.send(); await ok.send(); await w.sync();
  return { w, shareRefusal, approved: counts(F, 'approved says'), minted: counts(F, 'minted says'), mintedOnRelay: (await readNames(w, w.j.key)).includes('minted says'), stranger: await stranger(w), writers: w.caps().filter((c) => c.rights.includes('write')).map((c) => c.subject).sort(), Fpub: F.devicePub, okPub: ok.key.pub, invPub: w.inv.pub };
});

/** The plan. The member's grant carries `grant` (the engine's own join gives read and write only and has no call to do otherwise, so the invite key signs the member's grant once more with
 *  grant in it); the member signs a capability for a friend; the friend writes; then the founder removes `remove` ('member', or 'other': a second member who had nothing to do with the friend).
 *  `capForm`: how the friend's capability names the friend's writer: 'exact' (guest.<member>.c1) or 'pattern' (guest.<member>.*): neither is a name the device finder in engine.mjs reads. */
const delegated = (remove, capForm = 'exact') => memo(async () => {
  const w = await world(2), [Mem, By] = w.joined, F = w.F, mem = await keyOf(Mem), mid = mem.pub.slice(0, 8), gone = remove === 'member' ? Mem : By;
  Acc.grantCap(Mem._handle, w.K, { subject: mem.pub, writer: `guest.${mid}.*`, scope: '*', rights: ['read', 'write', 'grant'] }); await w.sync();
  const friend = raw(w, { writer: `guest.${mid}.c1` });
  Acc.grantCap(Mem._handle, mem, { subject: friend.key.pub, writer: capForm === 'exact' ? friend.writer : `guest.${mid}.*`, scope: '*', rights: ['read', 'write'] });
  const box = await friend.boxKey(); await w.sync(Mem, F);
  friend.say('friend before'); await friend.send();
  say(F, 'founder before'); say(Mem, 'member before'); say(By, 'bystander before'); await w.sync();
  const grantable = () => Acc.canGrant(F._handle, mem.pub, { writer: `guest.${mid}.c2`, rights: ['read', 'write'] }, { roots: w.roots });
  const friendCaps = () => w.caps().filter((c) => c.subject === friend.key.pub);
  const before = { friend: counts(F, 'friend before'), member: counts(F, 'member before'), friendCaps: friendCaps().map((c) => [c.writer, c.rights.join('/')]), friendGrantedByMember: friendCaps().every((c) => c.grantedBy === mem.pub),
    friendListed: F.devices().some((d) => d.pub === friend.key.pub), memberListed: F.devices().some((d) => d.pub === mem.pub), memberGrant: w.caps().some((c) => c.subject === mem.pub && c.rights.includes('grant')), memberCanGrant: grantable(),
    friendBoxReachedFounder: core.entries(F._handle).some((e) => e.kind === 'box-key' && e.body && e.body.device === friend.key.pub), stranger: await stranger(w) };
  const oldKey = w.j.key, removed = await F.removeDevices([gone.devicePub]);
  const friendKey = await friend.follow(oldKey);
  say(F, 'founder after'); say(Mem, 'member after'); say(By, 'bystander after'); friend.say('friend after'); const sent = await friend.send(friendKey || oldKey); await w.sync();
  const rekey = core.entries(F._handle).find((e) => e.kind === 'rekey'), newKey = await currentKey(F);
  const after = { removed, friendSent: sent.published, friend: counts(F, 'friend after'), friendEarlier: counts(F, 'friend before'), member: counts(F, 'member after'), bystander: counts(F, 'bystander after'), memberEarlier: counts(F, 'member before'),
    founderReachesBystander: counts(By, 'founder after'), founderReachesMember: counts(Mem, 'founder after'), memberCanGrant: grantable(), memberCaps: w.caps().filter((c) => c.subject === mem.pub).map((c) => c.rights.join('/')),
    wrapsFor: Object.keys(rekey.body.wraps), friendReadsFounder: !!friendKey && (await readNames(w, friendKey)).includes('founder after'), keyChanged: newKey !== oldKey, oldKeyReads: await readNames(w, oldKey), newKeyReads: await readNames(w, newKey), friendCapsInForce: friendCaps().length };
  return { w, Mem, By, friend, mem, box, before, after, remove };
});
const delegatedMember = delegated('member', 'exact'), delegatedMemberPattern = delegated('member', 'pattern'), delegatedOther = delegated('other', 'exact');

// ---- [engine] Q0: is a link single-use? -----------------------------------------------------------------------------------------------------------------------------------------------
test('Q0 [engine] the first person to open a link counts at the founder, and a device with no grant is refused: the controls for what follows', async () => {
  const { w, before } = await forwarded();
  assert.equal(before.member, true, 'the first person who opened the link: the entry counts at the founder');
  assert.ok(before.stranger.sent > 0 && before.stranger.quarantined > 0, 'control: what a device with no grant sent did arrive at the founder, and was held back');
  assert.equal(before.stranger.counted, false); assert.equal(before.stranger.held, false);
  assert.equal(before.inviteGrants, 1, 'the founder made one invitation, and it is the only grant the founder itself signed for guests');
  assert.equal(before.devices, 3, 'every device that opened the link is in the founder\'s list, which shows no sign of which brought which');
});

test('typed gap: a link can be limited to the person it was made for: a second person who opens the SAME link does not count at the founder', { todo: 'a link is a key, not a person: createInvite signs a grant for the invite key, the link carries that key\'s seed, and each joiner signs its own device grant with it (engine.mjs join; access.mjs createInvite: "a link cannot be limited to a single use by the log alone"). Nothing the founder says is asked. STILL OPEN where no rule is written; CLOSED where the founder has said only they add people (the test below, and app/test/rules.test.mjs)' }, async () => {
  const { before } = await forwarded();
  assert.equal(before.member, true, 'control: the first person counts');
  assert.equal(before.stranger.counted, false, 'control: the founder\'s check does refuse a device with no grant');
  assert.equal(before.friendOnRelay, true, 'control: the second person\'s entry was sent: it is on the relay, whatever the founder makes of it');
  assert.equal(before.friend, false, 'the second person to open the same link: counted at the founder, as a device of its own');
});

test('Q0 [engine] with the founder\'s rule on ("only I add people"): a link can be limited to the person it was made for: a second person who opens the SAME link does not count at the founder', async () => {
  const { before } = await forwardedRule();
  assert.equal(before.member, true, 'control: the first person counts');
  assert.equal(before.stranger.counted, false, 'control: the founder\'s check does refuse a device with no grant');
  assert.equal(before.friendOnRelay, true, 'control: the second person\'s entry was sent: it is on the relay, whatever the founder makes of it');
  assert.deepEqual([before.linkRights, before.memberWrites, before.friendWrites], [['read'], true, false], 'control: the link carries read only, and the founder\'s yes is what made the first person a writer');
  assert.equal(before.friend, false, 'the second person to open the same link: counted at the founder, as a device of its own');
});

// ---- [engine+raw] Q4: a member holding the full link adds a device without the founder -----------------------------------------------------------------------------------------------------
test('Q4 [engine+raw] the engine stops a joined device making a link of its own, a device the founder approved counts, and a device with no grant does not: the controls', async () => {
  const m = await minted();
  assert.equal(m.shareRefusal, 'NOT_FOUNDER', 'a joined device cannot make a link: this is the guard, and it is a check in the engine (engine.mjs makeShare)');
  assert.equal(m.approved, true, 'control: a device the founder approved, sent through the same path as the minted one, counts: the path works');
  assert.ok(m.stranger.sent > 0 && m.stranger.quarantined > 0 && m.stranger.counted === false, 'control: a device with no grant arrives and is refused');
  assert.equal(m.listed, true, 'the founder\'s device list does show the made-up device, as one more device');
});

test('typed gap: a member who holds the full link cannot add a device the founder has not let in', { todo: 'the guard is the engine\'s NOT_FOUNDER on share(), not a key: the link carries the invite key\'s seed, that key holds the right to grant, and the founder counts whatever it signs for (the engine\'s own join is exactly that, signed by the joiner). Observed: a device the member made up counted. STILL OPEN where no rule is written; CLOSED where the founder has said only they add people (the test below, and app/test/rules.test.mjs)' }, async () => {
  const m = await minted();
  assert.equal(m.approved, true, 'control: the path a minted device travels works (a device the founder approved counts)');
  assert.equal(m.stranger.counted, false, 'control: the founder\'s check refuses a device with no grant');
  assert.equal(m.shareRefusal, 'NOT_FOUNDER');
  assert.equal(m.mintedOnRelay, true, 'control: the made-up device\'s entry was sent: it is on the relay, whatever the founder makes of it');
  assert.equal(m.minted, false, 'a device the member made up from the link, with a key and a name of its own');
});

test('Q4 [engine+raw] with the founder\'s rule on ("only I add people"): a member who holds the full link cannot add a device the founder has not let in', async () => {
  const m = await mintedRule();
  assert.equal(m.approved, true, 'control: the path a minted device travels works (a device the founder approved counts)');
  assert.equal(m.stranger.counted, false, 'control: the founder\'s check refuses a device with no grant');
  assert.equal(m.shareRefusal, 'NOT_FOUNDER');
  assert.equal(m.mintedOnRelay, true, 'control: the made-up device\'s entry was sent: it is on the relay, whatever the founder makes of it');
  assert.equal(m.minted, false, 'a device the member made up from the link, with a key and a name of its own');
  assert.deepEqual(m.writers, [m.Fpub, m.okPub].sort(), 'and the only keys that may write are the founder\'s and the one it signed for by hand: the link\'s own key cannot write');
  assert.equal(m.writers.includes(m.invPub), false);
});

// ---- [access] Q1: with the invite carrying grant, can a member give a friend a capability that counts? ----------------------------------------------------------------------------------------
/** one log, no relay: the founder (root key), an invite, and people who write. `rights` is what the link carries. */
function room(rights = ['read', 'write', 'grant']) {
  const store = core.memoryStore(), root = I.generateKey(), roots = { [root.pub]: true };
  const founder = core.open('eodb', { writer: 'founder.t1', store }); I.ensureKinds(founder); Acc.ensureKinds(founder);
  core.weave(founder, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  const invite = Acc.createInvite(founder, root, { scope: '*', rights, writer: 'guest.*' }), K = I.keyFromSeed(Acc.parseInvite(invite.link).seed);
  const w = {
    store, root, roots, founder, invite, K, rights,
    who: (lane = (id) => `guest.${id}.t1`) => { const key = I.generateKey(), id = key.pub.slice(0, 8), writer = lane(id); return { key, id, writer, h: core.open('eodb', { writer, store }) }; },
    /** a joined device: the engine's own join, the invite key signs a grant for the device's key (engine.mjs, the guest branch of openSpace) */
    join: (m) => Acc.grantCap(m.h, K, { subject: m.key.pub, writer: `guest.${m.id}.*`, scope: '*', rights }),
    note: (m, text, key = m.key) => { const e = core.weave(m.h, { cell: 'INS·Figure', kind: 'note', addr: `note:${m.writer}:${text}`, body: { text } }); I.signIds(m.h, key, [e.id]); return e; },
    counted: (e) => Acc.verifyAccess(founder, { roots }).counted.has(e.id),
    /** the engine's own admission rule (engine.mjs admission over pharos gate), asked of one entry against the rest of the log */
    admitted: (e) => { const replica = core.open('eodb', { writer: 'replica', store: core.memoryStore(), frame: false }); core.appendTo(replica, 'all.phr', core.entries(founder).filter((x) => x.id !== e.id)); return admission(gate(replica, { roots }), replica, undefined, roots).filter(replica, [e]).ok.has(e.id); },
    grantable: (m, to, r = ['read', 'write']) => Acc.canGrant(founder, m.key.pub, { writer: to.writer, rights: r }, { roots }),
    capsOf: (m) => Acc.verifyAccess(founder, { roots }).caps.filter((c) => c.subject === m.key.pub),
    /** what removeDevices does to the grants, copied from engine.mjs as read at aff4ba7: each KEPT device is granted again at the root (read and write: `regrant`), the root vouches for what each
     *  REMOVED device wrote while it belonged, then the root revokes its own grants for `guest.*` (the invitations) and any of its grants to a removed device. Its key change is not here: access rules do not see keys. */
    removeLikeTheEngine({ gone, keep, regrant = ['read', 'write'], revokeInvite = true }) {
      for (const d of keep) Acc.grantCap(founder, root, { subject: d.key.pub, writer: `guest.${d.id}.*`, scope: '*', rights: regrant });
      const counted = Acc.verifyAccess(founder, { roots }).counted;
      const kept = core.entries(founder).filter((e) => e.kind === 'note' && counted.has(e.id) && gone.some((d) => String(e.by).startsWith(`guest.${d.id}.`))).map((e) => e.id);
      if (kept.length) I.signIds(founder, root, kept);
      const dead = new Set(gone.map((d) => d.key.pub));
      if (revokeInvite) for (const e of core.entries(founder).filter((x) => x.kind === 'capability' && x.body && x.body.grantedBy === root.pub && (x.body.writer === 'guest.*' || dead.has(x.body.subject)))) Acc.revoke(founder, root, e.id, 'device removed');
    },
  };
  return w;
}

test('Q1 [access] an invite that carries grant: a member gives a friend a narrower capability, and the friend\'s entries count and pass the engine\'s admission rule', () => {
  const w = room(['read', 'write', 'grant']), m = w.who(), c = w.who(() => `guest.${m.id}.c1`), d = w.who();
  w.join(m);
  assert.equal(w.counted(w.note(m, 'member says')), true, 'control: the member\'s own entry counts, so the invite and its grant work at all');
  assert.equal(w.capsOf(m)[0].rights.includes('grant'), true, 'the member\'s capability carries grant, because the invite did');
  const e = w.note(c, 'friend says');
  assert.equal(w.counted(e), false, 'control: before the member grants anything, the friend\'s entry does not count');
  assert.equal(w.admitted(e), false, 'control: and the engine\'s admission rule refuses it');
  assert.equal(w.grantable(m, c), true, 'the member may hand on a capability for its own lane');
  Acc.grantCap(m.h, m.key, { subject: c.key.pub, writer: c.writer, scope: '*', rights: ['read', 'write'] });
  assert.equal(w.counted(e), true, 'the same entry counts once the member has granted the friend a capability');
  assert.equal(w.admitted(e), true, 'and the engine\'s admission rule takes it in');
  // only narrower: a lane the member does not hold is not the member's to give
  Acc.grantCap(m.h, m.key, { subject: d.key.pub, writer: d.writer, scope: '*', rights: ['read', 'write'] });
  assert.equal(w.grantable(m, d), false); assert.equal(w.counted(w.note(d, 'outside the member\'s lane')), false, 'a capability for a name outside the member\'s own does not count: a grant can only narrow');
  assert.equal(w.grantable(m, c, ['read', 'write', 'grant']), true, 'and the member may pass the right to invite on as well: the friend can invite a friend, with no end to the chain');
});

test('Q1 [access] the invite as the engine makes it today (no grant in the link): the member\'s own capability cannot hand anything on, though the link\'s key can', () => {
  const w = room(['read', 'write']), m = w.who(), c = w.who(() => `guest.${m.id}.c1`), t = w.who(); w.join(m);
  assert.equal(w.counted(w.note(m, 'member says')), true, 'control: the member counts');
  assert.equal(w.capsOf(m)[0].rights.includes('grant'), false, 'the member\'s capability has no grant');
  assert.equal(w.grantable(m, c), false);
  Acc.grantCap(m.h, m.key, { subject: c.key.pub, writer: c.writer, scope: '*', rights: ['read', 'write'] });
  assert.equal(w.counted(w.note(c, 'friend via the member')), false, 'what the member signs with its own key hands nothing on');
  assert.equal(Acc.verifyAccess(w.founder, { roots: w.roots }).caps.find((x) => x.subject === w.invite.pub).rights.includes('grant'), true, 'but the invite key itself holds grant (createInvite adds it)');
  Acc.grantCap(m.h, w.K, { subject: t.key.pub, writer: `guest.${t.id}.*`, scope: '*', rights: ['read', 'write'] });   // the member, with the key in the link, for a device of its own making
  assert.equal(w.counted(w.note(t, 'made-up device says')), true, 'with the key in the link, the member can make a device that counts, and nobody had to say yes');
});

// ---- [engine+raw] Q2, Q3: the founder removes the member (the real removeDevices) --------------------------------------------------------------------------------------------------------------
for (const [label, run] of [['named guest.<member>.c1', delegatedMember], ['named guest.<member>.* (the member\'s own pattern)', delegatedMemberPattern]]) {
  test(`Q1, Q2 [engine+raw] the member's friend (capability ${label}) counts, is not found by the founder's device list, and stops counting when the founder removes the member`, async () => {
    const { before, after, w, friend } = await run();
    assert.equal(before.friend, true, 'control: the friend\'s entry counts at the founder before the removal: the member\'s capability to the friend, and the path, work');
    assert.equal(before.friendGrantedByMember, true, 'the friend\'s grant is signed by the member, not by the invite key or the founder');
    assert.equal(before.friendListed, false, 'the founder\'s device list does not show the friend: no name of the form the device finder reads (guest.<8 hex>.* for a key that starts with those 8)');
    assert.equal(before.memberListed, true, 'control: the member is in the list');
    assert.equal(before.memberGrant, true, 'control: the member holds grant at the founder'); assert.equal(before.memberCanGrant, true);
    assert.ok(before.stranger.sent > 0 && before.stranger.quarantined > 0 && !before.stranger.counted, 'control: a device with no grant arrives and is refused');
    assert.equal(after.removed.removed, 1); assert.equal(after.removed.kept, 1, 'one device removed, one kept');
    assert.equal(after.member, false, 'control: the member\'s own entry written after the removal does not count: the removal took effect');
    assert.equal(after.bystander, true, 'control: the device that was kept still writes and counts');
    assert.equal(after.founderReachesBystander, true, 'control: and reads what the founder writes next');
    assert.equal(after.friendSent > 0, true, 'control: the friend\'s later entry did go out to the relay');
    assert.ok(after.oldKeyReads.includes('friend after'), 'control: it sits in the old key\'s box, the one the friend can still put into');
    assert.ok(!after.oldKeyReads.includes('bystander after') && after.newKeyReads.includes('bystander after'), 'the kept device had not heard of the removal when it wrote, and it looked before it sent: its entry is under the new key only (removal-unsent.test.mjs)');
    assert.equal(after.friend, false, 'the friend\'s entry written after the removal does not count');
    assert.equal(after.friendCapsInForce, 0, 'and no capability for the friend is in force any more');
    const now = await currentKey(w.F);
    await friend.send(now); await w.sync(w.F);
    assert.ok((await readNames(w, now)).includes('friend after'), 'control: put under the new key, where the founder reads');
    assert.equal(counts(w.F, 'friend after'), false, 'and it still does not count: the friend is refused on its grant, not left unread');
  });
}

test('Q2 [engine+raw] what the friend wrote before the member was removed still counts: the founder vouches for the member\'s lane, and the friend writes inside it', async () => {
  const { before, after } = await delegatedMember();
  assert.equal(before.friend, true, 'control: it counted before');
  assert.equal(after.friend, false, 'control: the friend\'s later entry does not');
  assert.equal(after.memberEarlier, true, 'what the member wrote before stays (removal.test.mjs says so too)');
  assert.equal(after.friendEarlier, true, 'and what the friend wrote before stays');
});

test('Q3 [engine+raw] after the removal and the key change the friend cannot read what the founder writes next: no key is wrapped for it, though it has a valid box key; the old key reads nothing of it', async () => {
  const { friend, mem, By, box, before, after } = await delegatedMember();
  assert.equal(boxKeyValid(friend.h.name, box), true, 'control: the friend\'s box key is one the engine accepts');
  assert.equal(before.friendBoxReachedFounder, true, 'control: it reached the founder\'s log, so it is not for lack of one that no key is wrapped');
  assert.equal(after.keyChanged, true, 'control: the key did change');
  assert.deepEqual(after.wrapsFor, [By.devicePub], 'the new key is wrapped for the device that was kept and for nobody else');
  assert.equal(after.wrapsFor.includes(friend.key.pub) || after.wrapsFor.includes(mem.pub), false);
  assert.equal(after.oldKeyReads.includes('founder before'), false, 'the box the old key opens has been emptied, so not even what was written before the change is read from the relay (a device that already has it keeps it)');
  assert.ok(after.newKeyReads.includes('founder after'), 'control: the same read with the new key finds what the founder wrote after');
  assert.equal(after.oldKeyReads.includes('founder after'), false, 'the old key, which the friend holds, finds nothing of what the founder wrote after');
  assert.equal(after.founderReachesBystander, true, 'control: the device that was kept reads it');
  assert.equal(after.founderReachesMember, false, 'and the removed member does not');
});

test('Q2 [access+copy] removing the member ends the friend whatever the friend\'s writer is called, and the access layer agrees the friend may no longer read; what the friend wrote before stays; another member carries on', () => {
  for (const form of ['exact', 'pattern']) {
    const w = room(), m = w.who(), b = w.who(), c = w.who(() => `guest.${m.id}.c1`); w.join(m); w.join(b);
    Acc.grantCap(m.h, m.key, { subject: c.key.pub, writer: form === 'exact' ? c.writer : `guest.${m.id}.*`, scope: '*', rights: ['read', 'write'] });
    const was = { m: w.note(m, 'm1'), c: w.note(c, 'c1'), b: w.note(b, 'b1') };
    for (const k of ['m', 'c', 'b']) assert.equal(w.counted(was[k]), true, `control (${form}): ${k} counted before the removal`);
    assert.equal(Acc.canRead(w.founder, c.key.pub, 'note:x', { roots: w.roots }), true, 'control: the friend may read');
    w.removeLikeTheEngine({ gone: [m], keep: [b] });
    assert.equal(w.counted(w.note(m, 'm2')), false, `control (${form}): the member's later entry does not count`); assert.equal(w.counted(w.note(b, 'b2')), true, 'control: the kept device\'s does');
    assert.equal(w.counted(w.note(c, 'c2')), false, `the friend's later entry does not count (${form})`);
    assert.equal(w.counted(was.c) && w.counted(was.m), true, 'what they wrote before still counts');
    assert.equal(Acc.canRead(w.founder, c.key.pub, 'note:x', { roots: w.roots }), false, 'the friend holds no capability that reads. (The engine does not ask canRead: what a device can read is the space key it holds)');
  }
});

test('Q2 [access] revoking only the member\'s own capability, not the invite, also ends the friend and leaves another member as they were: a finer tool exists, and removeDevices does not use it', () => {
  const w = room(), m = w.who(), b = w.who(), c = w.who(() => `guest.${m.id}.c1`); w.join(m); w.join(b);
  Acc.grantCap(m.h, m.key, { subject: c.key.pub, writer: c.writer, scope: '*', rights: ['read', 'write'] });
  assert.equal(w.counted(w.note(c, 'c1')) && w.counted(w.note(m, 'm1')) && w.counted(w.note(b, 'b1')), true, 'control: all three count first');
  const cap = core.entries(w.founder).find((e) => e.kind === 'capability' && e.body.subject === m.key.pub);
  Acc.revoke(w.founder, w.root, cap.id, 'this member only');
  assert.equal(w.counted(w.note(m, 'm2')), false, 'control: the member is out'); assert.equal(w.counted(w.note(c, 'c2')), false, 'the friend is out: a grant ends everything signed under it');
  assert.equal(w.counted(w.note(b, 'b2')), true, 'another member, with no new grant at all, is untouched');
});

// ---- the rule as a founder would set it: what removing someone does to the members who stay ---------------------------------------------------------------------------------------------------
test('Q2 [engine+raw] removing a member who has no tie to the friend: the removal takes effect and the member who stays goes on writing and reading (the controls for the gap below)', async () => {
  const { before, after } = await delegatedOther();
  assert.equal(before.friend, true, 'control: the friend counted before'); assert.equal(before.memberCanGrant, true, 'control: the member could invite before');
  assert.equal(after.removed.removed, 1); assert.equal(after.bystander, false, 'control: the removed member\'s later entry does not count');
  assert.equal(after.member, true, 'control: the kept member still writes and counts'); assert.equal(after.founderReachesMember, true, 'and reads what the founder writes next');
});

test('Q2 [engine+raw] removing one member leaves the other members\' right to invite, and the friends they brought, as they were', async () => {
  const { friend, mem, before, after } = await delegatedOther();
  assert.equal(before.friend, true, 'control: the friend counted before'); assert.equal(before.memberCanGrant, true, 'control: the member could invite before');
  assert.equal(after.member, true, 'control: the kept member still writes'); assert.equal(after.bystander, false, 'control: the removal took effect');
  assert.equal(after.friendSent > 0, true, 'control: the friend\'s later entry was sent');
  assert.deepEqual({ memberMayStillInvite: after.memberCanGrant, friendCountsNow: after.friend, friendWroteBeforeCounts: after.friendEarlier, friendGetsTheNewKey: after.wrapsFor.includes(friend.key.pub), friendReadsWhatTheFounderWroteAfter: after.friendReadsFounder },
    { memberMayStillInvite: true, friendCountsNow: true, friendWroteBeforeCounts: true, friendGetsTheNewKey: true, friendReadsWhatTheFounderWroteAfter: true }, 'after the founder removed a different member, what the kept member and its friend have');
  assert.ok(after.wrapsFor.includes(mem.pub));
});

test('Q3 [engine+raw] a key change with nobody removed is for a member\'s friend too', async () => {
  const w = await world(1), [Mem] = w.joined, F = w.F, mem = await keyOf(Mem), mid = mem.pub.slice(0, 8);
  Acc.grantCap(Mem._handle, w.K, { subject: mem.pub, writer: `guest.${mid}.*`, scope: '*', rights: ['read', 'write', 'grant'] }); await w.sync();
  const friend = raw(w, { writer: `guest.${mid}.c1` });
  Acc.grantCap(Mem._handle, mem, { subject: friend.key.pub, writer: friend.writer, scope: '*', rights: ['read', 'write'] });
  await friend.boxKey(); await w.sync(Mem, F); friend.say('friend before'); await friend.send(); await w.sync();
  assert.equal(counts(F, 'friend before'), true, 'control: the friend counts');
  const oldKey = w.j.key; await F.rotateKeys();
  const next = await friend.follow(oldKey);
  assert.equal(next, await currentKey(F), 'the friend can open the new key');
});

test('Q2 [engine+raw] the founder can take out the friend alone: the grant the member gave ends with the removal, the member stays', async () => {
  const w = await world(1), [Mem] = w.joined, F = w.F, mem = await keyOf(Mem), mid = mem.pub.slice(0, 8);
  Acc.grantCap(Mem._handle, w.K, { subject: mem.pub, writer: `guest.${mid}.*`, scope: '*', rights: ['read', 'write', 'grant'] }); await w.sync();
  const friend = raw(w, { writer: `guest.${mid}.c1` });
  Acc.grantCap(Mem._handle, mem, { subject: friend.key.pub, writer: friend.writer, scope: '*', rights: ['read', 'write'] });
  await friend.boxKey(); await w.sync(Mem, F); friend.say('friend before'); await friend.send(); await w.sync();
  assert.equal(counts(F, 'friend before'), true, 'control: the friend counts');
  const oldKey = w.j.key; await F.removeDevices([friend.key.pub]);
  assert.equal(await friend.follow(oldKey), null, 'no new key for the friend');
  assert.deepEqual(w.caps().filter((c) => c.subject === friend.key.pub), [], 'and no grant for it stands, though the member who signed one stays');
  friend.say('friend after'); await friend.send(await currentKey(F)); say(Mem, 'member after'); await w.sync();
  assert.ok((await readNames(w, await currentKey(F))).includes('friend after'), 'control: what it sent did arrive');
  assert.equal(counts(F, 'friend after'), false); assert.equal(counts(F, 'member after'), true, 'control: the member carries on');
  assert.equal(counts(F, 'friend before'), true, 'and what the friend wrote while it belonged stays');
});

test('Q2 [access+copy] what would have to change in the removal, as a model and not the engine: re-grant the members who stay WITH grant, and their friends go on counting; the one removed still takes theirs with them', () => {
  for (const regrant of [['read', 'write'], ['read', 'write', 'grant']]) {
    const w = room(), m = w.who(), b = w.who(), c = w.who(() => `guest.${m.id}.c1`), cb = w.who(() => `guest.${b.id}.c1`); w.join(m); w.join(b);
    Acc.grantCap(m.h, m.key, { subject: c.key.pub, writer: c.writer, scope: '*', rights: ['read', 'write'] }); Acc.grantCap(b.h, b.key, { subject: cb.key.pub, writer: cb.writer, scope: '*', rights: ['read', 'write'] });
    assert.equal(w.counted(w.note(c, 'c1')) && w.counted(w.note(cb, 'cb1')), true, 'control: both friends count before');
    w.removeLikeTheEngine({ gone: [b], keep: [m], regrant });
    assert.equal(w.counted(w.note(cb, 'cb2')), false, `control: the removed member's friend is out (re-grant ${regrant.join('/')})`); assert.equal(w.counted(w.note(m, 'm2')), true, 'control: the kept member counts');
    assert.equal(w.counted(w.note(c, 'c2')), regrant.includes('grant'), regrant.includes('grant') ? 'the kept member\'s friend carries on' : 'with the engine\'s read/write re-grant the kept member\'s friend is out');
    assert.equal(w.grantable(m, c), regrant.includes('grant'));
  }
});

// ---- [engine] the link forwarded: the friend is a device of its own ------------------------------------------------------------------------------------------------------------------------------
test('Q2, Q3 [engine] a friend who opened the member\'s link, when the member is removed: the member is out and stays out (the controls)', async () => {
  const { before, after } = await forwarded();
  assert.equal(before.member && before.friend && before.keeper, true, 'control: all three counted before the removal');
  assert.equal(after.removed.removed, 1, 'one device removed'); assert.equal(after.member, false, 'control: the removed member\'s later entry does not count');
  assert.equal(after.memberOut, true, 'control: the removed member knows it is out'); assert.equal(after.memberReadsFounder, false, 'and does not read what the founder writes next');
});

// ---- [engine] the link made for a member: what comes in on it goes with the member ----------------------------------------------------------------------------------------------------------------------------
/** the founder, a member and a bystander on the founder's link, and a friend on the link the founder made FOR the member. `earlier`: the founder first removes a fourth device, which ends the links and signs the kept grants again. */
const sponsored = (earlier) => memo(async () => {
  const w = await world(earlier ? 3 : 2), [Mem, Keep, Extra] = w.joined, F = w.F;
  const Fri = await open({ join: await F.sponsorLink({ routes: [`relay:${w.r.url}`], for: Mem.devicePub }) });
  const sync = (...who) => w.sync(F, Mem, Keep, Fri, ...who);
  await sync(); say(Mem, 'member before'); say(Fri, 'friend before'); say(Keep, 'keeper before'); await sync();
  if (earlier) { await F.removeDevices([Extra.devicePub]); await sync(); await sync(); }
  const before = { member: counts(F, 'member before'), friend: counts(F, 'friend before'), keeper: counts(F, 'keeper before'), letIn: F.letInBy(Mem.devicePub).map((d) => d.pub), keeperLetIn: F.letInBy(Keep.devicePub).map((d) => d.pub) };
  const oldKey = await currentKey(F), removed = await F.removeDevices([Mem.devicePub]);
  say(F, 'founder after'); say(Mem, 'member after'); say(Fri, 'friend after'); say(Keep, 'keeper after'); await sync();
  const rekey = core.entries(F._handle).find((e) => e.kind === 'rekey' && e.body.from === keyId(oldKey));
  const after = { removed, member: counts(F, 'member after'), friend: counts(F, 'friend after'), friendReadsFounder: counts(Fri, 'founder after'), memberReadsFounder: counts(Mem, 'founder after'), keeper: counts(F, 'keeper after'), keeperReadsFounder: counts(Keep, 'founder after'),
    friendOut: Fri.report().share.removed, friendEarlier: counts(F, 'friend before'), wrapsFor: Object.keys(rekey.body.wraps).sort(), friendGrants: w.caps().filter((c) => c.subject === Fri.devicePub).length };
  return { w, Mem, Fri, Keep, before, after };
});
for (const [when, run] of [['', sponsored(false)], [', also after an earlier removal of somebody else', sponsored(true)]]) {
  test(`Q2, Q3 [engine] when the founder removes a member, a device that member let in with the link made for them stops counting and cannot read what the founder writes next${when}`, async () => {
    const { Fri, Keep, before, after } = await run();
    assert.equal(before.member && before.friend && before.keeper, true, 'control: all three counted before the removal');
    assert.deepEqual(before.letIn, [Fri.devicePub], 'the founder is told beforehand who would go with the member'); assert.deepEqual(before.keeperLetIn, [], 'and that nobody would go with the bystander');
    assert.deepEqual([after.removed.removed, after.removed.kept], [2, 1], 'the member and the friend go, the bystander stays');
    assert.equal(after.member, false); assert.equal(after.memberReadsFounder, false, 'control: the removal took effect');
    assert.equal(after.keeper, true, 'control: a device that stays still writes and counts'); assert.equal(after.keeperReadsFounder, true, 'and reads what the founder wrote after the removal');
    assert.deepEqual({ friendCountsNow: after.friend, friendReadsWhatTheFounderWroteAfter: after.friendReadsFounder, friendKnowsItIsOut: after.friendOut, friendGrants: after.friendGrants }, { friendCountsNow: false, friendReadsWhatTheFounderWroteAfter: false, friendKnowsItIsOut: true, friendGrants: 0 }, 'after the founder removed the member who let it in, what the friend has');
    assert.deepEqual(after.wrapsFor, [Keep.devicePub], 'the new key is for the bystander alone');
    assert.equal(after.friendEarlier, true, 'what the friend wrote while it belonged stays');
  });
}

test('typed gap: a friend who opened the founder\'s OWN link, passed on by a member, goes when that member is removed', { todo: 'the founder\'s own link admits whoever holds it, and the friend\'s grant is signed by the invite key exactly as the member\'s and a bystander\'s are, so nothing in the log or on the founder\'s device says who passed it on. A link made for the member (sponsorLink, the tests above) is what says so. Observed: the friend goes on counting and reading' }, async () => {
  const { before, after } = await forwarded();
  assert.equal(before.friend, true, 'control: the friend counted before'); assert.equal(after.member, false, 'control: the removal took effect');
  assert.equal(after.memberReadsFounder, false, 'control: and the removed member reads nothing of the founder\'s next entry');
  assert.equal(after.keeper, true, 'control: a device kept as the others were still writes and counts'); assert.equal(after.keeperReadsFounder, true, 'and reads what the founder wrote after the removal');
  assert.equal(after.friendOnRelay, true, 'control: the friend\'s entry after the removal was sent: it is on the relay');
  assert.deepEqual(before.friendGrantors, before.memberGrantors, 'the friend and the member were granted by the same key');
  assert.deepEqual({ friendCountsNow: after.friend, friendReadsWhatTheFounderWroteAfter: after.friendReadsFounder }, { friendCountsNow: false, friendReadsWhatTheFounderWroteAfter: false }, 'after the founder removed the member who passed the link on, what the friend has');
});
