// The founder's rules list on real spaces over a real relay: "people who make a space decide if people can add others or not". The pure reading is app/hyphae/test/rules.test.mjs; the words are app/test/rules-ui.test.mjs.
//
// THE QUESTION. A link carries the key that signs a new device's grant (access.mjs createInvite; member-invite-falsify.test.mjs Q0, Q4), so a link that gives read and write can be forwarded, and whoever opens it is a writer
// the founder never chose. A "no" written in a list would be a sentence, not a fact. The design: when the founder says only they add people, the link they make carries READ ONLY, so the key in it cannot sign a write; a device that
// arrives looks and cannot change anything until the founder's own grant (engine `letIn`) says it may. THE FALSIFIER (test 2) is the member-invite falsifier's own scene with the rule on: a link forwarded to a second person, and
// a member who makes up a device from the link, both driven by a MODIFIED CLIENT (the engine's READ_ONLY check bypassed: weave under the device's own name and sign with its own key), judged by the founder's own engine.
// What would show it wrong: a second person on the same link who counts; a made-up device that counts; a founder's yes that does not make the device write (or makes it able to say yes to others); a link made BEFORE the rule that still adds people;
// a guest whose rule entry changes the founder's rule; a default that overwrites a pocket's own rule; an engine that does one thing and a screen that says another (test 8 asks the engine, for every pair of values, what `arrivalOf` claims).
// Every "does not count" asserts first that the same path with a grant that is real DOES count, and that the entry arrived: an earlier set of oracles here was vacuous because every write threw the same error on both sides.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as Car from '../vendor/pharos/carrier.mjs';
import * as N from '../net.mjs';
import * as RS from '../rules-space.mjs';
import * as R from '../hyphae/rules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = []; let relay;
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* already closed */ } } await relay?.close().catch(() => {}); });
const open = async (extra = {}, b = mk()) => { const s = await openSpace({ name: 'rules', ...b, cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const sync = async (all, rounds = 3) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const counts = (s, name) => s.view().some((e) => e.op === 'ws+' && e.body.name === name && e.ok);
const held = (s, name) => s.view().some((e) => e.op === 'ws+' && e.body.name === name);
const say = (s, name) => s.append('ws+', { id: name.replaceAll(' ', '-'), name });
const keyOf = async (s) => I.keyFromSeed(hex(await s._store.getSecret('device-seed')));
const keyId = (k) => hex(core.sha256(new TextEncoder().encode(`eodb-keyid/1|${k}`))).slice(0, 32);   // engine.mjs keyId
const carrierFor = async (r, key) => { const sealer = N.nameSealer(key); return N.segmentCarrier(N.sealedBlobNames(Object.assign(N.httpCarrier(r.url, { spaceKey: key }), { routeUri: r.url }), sealer), await N.importKey(key), keyId(key), sealer); };
const readNames = async (r, key) => { const c = await carrierFor(r, key), out = []; for (const n of await c.list()) { if (!Car.parseName(n)) continue; const b = await c.get(n).catch(() => null); if (b) for (const e of Car.segmentEntries(n, b).ents) if (e.body && typeof e.body.name === 'string') out.push(e.body.name); } return out; };
const currentKey = async (F) => JSON.parse(new TextDecoder().decode(await F._store.getSecret('share'))).key;

/** a MODIFIED CLIENT: this device writes with the engine's own READ_ONLY check bypassed (weave under its own writer name, sign with its own key) and sends it. What it can do is what its grants allow, and the founder's engine is the judge. */
async function forge(D, name, { as = null } = {}) {
  const key = as || await keyOf(D), e = core.weave(D._handle, { cell: 'INS·Figure', kind: 'ws', addr: `ws:${name}`, body: { id: name.replaceAll(' ', '-'), name } });
  I.signIds(D._handle, key, [e.id]);
  const j = parseJoin(D._link), sent = await Car.publish(D._handle, await carrierFor(relay, j.key));
  return sent.published;
}
/** the founder, `n` devices that opened its link, and what the engine says of them */
async function pocket({ name, rules = {}, members = 0, before = false }) {
  relay ||= await startRelay({ port: 0 });
  const routes = [`relay:${relay.url}`], F = await open({ name }, mk());
  say(F, `${name} starts`);
  let link = null; if (before) link = await F.share({ routes });
  for (const [r, v] of Object.entries(rules)) await RS.setRule(F, r, v);
  link ||= await F.share({ routes });
  const joined = []; for (let i = 0; i < members; i++) { const D = await open({ name, join: link }); D._link = link; joined.push(D); }
  const all = [F, ...joined]; await sync(all);
  return { F, joined, all, link, routes, name, K: I.keyFromSeed(A.parseInvite(parseJoin(link).invite).seed), inv: A.parseInvite(parseJoin(link).invite), caps: () => A.verifyAccess(F._handle, { roots: { [F.rootPub]: true } }).caps };
}
const writers = (w) => w.caps().filter((c) => c.rights.includes('write')).map((c) => c.subject).sort();

// ---- 1. the controls: with no rule written, a link adds writers, as it always did ---------------------------------------------------------------------------------------------------------------------------
test('1. with no rule written the engine does what it always did, and the rules list says so: a link carries read and write, and a second person on the same link counts', async () => {
  const w = await pocket({ name: 'legacy', members: 2 }), [a, b] = w.joined;
  assert.deepEqual(RS.effectiveOf(w.F), R.effectiveRules({}), 'nothing is set');
  assert.equal(R.arrivalOf(RS.effectiveOf(w.F)), 'writes', 'the list says what happens: a person who opens a link changes things at once');
  assert.ok(parseJoin(w.link).invite && !w.link.startsWith('eodb-join:3:'), 'the link carries read and write');
  say(a, 'first says'); await forge(b, 'second says'); await sync(w.all);
  assert.equal(counts(w.F, 'first says'), true, 'control: the first person counts');
  assert.equal(counts(w.F, 'second says'), true, 'the second person on the same link counts too: a "no" with no rule written has nothing to stand on');
  assert.deepEqual(writers(w), [w.F.devicePub, a.devicePub, b.devicePub, w.inv.pub].sort(), 'the keys that may write: the founder, both people, and the link\'s own key, which holds write because the link does');
  assert.equal(a.mirror, false);
});


// ---- helpers for the tests that follow: a device the engine has never heard of, and the founder's hand ---------------------------------------------------------------------------------------------------
/** a device with a key and a store of its own and nothing else: what it says goes to the relay in the engine's own format and is judged by the founder's engine */
function raw(w, { key = I.generateKey(), writer = `guest.${key.pub.slice(0, 8)}.t1` } = {}) {
  const id = key.pub.slice(0, 8), h = core.open(w.F._handle.name, { writer, store: core.memoryStore(), frame: false });
  core.appendTo(h, 'seed.phr', core.entries(w.F._handle));
  return {
    key, id, h, writer,
    say(name) { const e = core.weave(h, { cell: 'INS·Figure', kind: 'ws', addr: `ws:${name}`, body: { id: name.replaceAll(' ', '-'), name } }); I.signIds(h, key, [e.id]); return e; },
    send: async () => Car.publish(h, await carrierFor(relay, await currentKey(w.F))),
  };
}
/** the founder signs a grant for a device by hand, as the account itself (the engine's `letIn` does this for a device it knows; this is for one it has never heard of: the control that the path counts) */
async function byHand(w, d, rights = ['read', 'write']) { A.grantCap(w.F._handle, I.keyFromSeed(hex(await w.F._store.getSecret('root-seed'))), { subject: d.key.pub, writer: `guest.${d.id}.*`, scope: '*', rights }); await w.F.settle(); await w.F.syncOnce(); }
/** a member signs, with the key its link carries, a grant for a new key (member-invite-falsify.test.mjs Q4), and the made-up device says something */
async function makeUp(w, member, name, rights = ['read', 'write']) {
  const me = raw(w);
  A.grantCap(member._handle, w.K, { subject: me.key.pub, writer: `guest.${me.id}.*`, scope: '*', rights });
  await Car.publish(member._handle, await carrierFor(relay, await currentKey(w.F)));   // the member's grant for it is sent (a mirror's own sync may not send what the engine did not write)
  me.say(name); await me.send(); return me;
}
const sent = (D, name) => forge(D, name);

// ---- 2. THE FALSIFIER ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
test('2. THE FALSIFIER: "only I add people" is a fact: a second person on the same link, and a device a member makes up from the link, fail; the founder\'s yes works, and is not passed on', async () => {
  const w = await pocket({ name: 'founder-only', rules: { add: 'founder' }, members: 3 }), [first, second, third] = w.joined, F = w.F;
  assert.equal(RS.effectiveOf(F).add, 'founder'); assert.equal(RS.effectiveOf(F).set.add, true);
  assert.ok(w.link.startsWith('eodb-join:3:'), 'the link the founder made carries read only'); assert.deepEqual(w.inv.rights, ['read'], 'in its own words');
  for (const D of w.joined) assert.equal(D.mirror, true, 'a device that opened it can look and not change');
  assert.throws(() => say(first, 'by the book'), /mirror|look/, 'the engine\'s own check says so too (and that check alone proves nothing: the modified client below goes round it)');
  assert.ok(F.devices().length === 3 && F.devices().every((d) => d.ready && d.mirror), 'control: all three are in the founder\'s list, can be sent a new key, and may only look');
  // controls: the path the attacks travel works. A device the founder lets in by hand counts; one with no grant is refused; what a modified client writes is sent and arrives
  const okd = raw(w), none = raw(w); await byHand(w, okd);
  okd.say('hand approved says'); none.say('stranger says'); await okd.send(); const arrived = await none.send(); await sync(w.all);
  assert.equal(counts(F, 'hand approved says'), true, 'control: a device the founder signed for counts, by the path the attacks take');
  assert.ok(arrived.published > 0 && (await readNames(relay, await currentKey(F))).includes('stranger says'), 'control: a stranger\'s entry reaches the relay'); assert.equal(counts(F, 'stranger says'), false, 'and is refused'); assert.equal(held(F, 'stranger says'), false);
  assert.ok(await sent(first, 'first before yes') > 0, 'control: a device that opened the link sends what a modified client writes'); await sync(w.all);
  assert.ok((await readNames(relay, await currentKey(F))).includes('first before yes'), 'control: it is on the relay');
  assert.equal(counts(F, 'first before yes'), false, 'but not counted: the grant it holds is to look');
  // the founder lets the first in: the engine's own call works for it, and so does the path a modified client uses
  const approved = await RS.letIn(F, first.devicePub); assert.deepEqual(approved.rights, ['read', 'write']); await sync(w.all);
  assert.equal(first.mirror, false, 'the device that was let in learns it may change things');
  say(first, 'first by the book'); await sync(w.all);
  assert.equal(counts(F, 'first by the book'), true, 'control: the founder\'s yes made a writer');
  assert.ok(await sent(first, 'first forged after yes') > 0); await sync(w.all); assert.equal(counts(F, 'first forged after yes'), true, 'control: and the modified client\'s path counts for a device the founder let in');
  // the attacks
  assert.ok(await sent(second, 'second forged') > 0 && await sent(third, 'third forged') > 0); await sync(w.all);
  assert.equal(counts(F, 'second forged'), false, 'a second person on the same link: refused'); assert.equal(counts(F, 'third forged'), false, 'and a third');
  const made = await makeUp(w, second, 'made up by the second'); await sync(w.all);
  assert.equal(counts(F, 'made up by the second'), false, 'a device a member makes up from the link: refused, whatever key and name it picked');
  assert.ok((await readNames(relay, await currentKey(F))).includes('made up by the second'), 'control: its entry did arrive');
  const asker = await makeUp(w, first, 'made up by one that was let in'); await sync(w.all);
  assert.equal(counts(F, 'made up by one that was let in'), false, 'a device the founder let in cannot make one either: its own grant cannot be handed on, and the link\'s key cannot write');
  // inside the lane of the device that was let in, which is the one place a grant from it could reach (a grant can only narrow what its grantor holds): it would count if the founder's yes carried the right to hand on
  const own = raw(w, { writer: `guest.${first.devicePub.slice(0, 8)}.c1` }); A.grantCap(first._handle, await keyOf(first), { subject: own.key.pub, writer: own.writer, scope: '*', rights: ['read', 'write'] });
  await Car.publish(first._handle, await carrierFor(relay, await currentKey(F))); own.say('let in by one the founder let in'); await own.send(); await sync(w.all);
  assert.equal(counts(F, 'let in by one the founder let in'), false, 'a device the founder let in cannot let in another with its own key either');
  assert.deepEqual(writers(w), [F.devicePub, first.devicePub, okd.key.pub].sort(), 'the only keys that may write: the founder, the one it let in, and the one it signed for by hand. Nothing a link or a member signed made one, and the link\'s own key cannot write.');
  assert.equal(writers(w).includes(w.inv.pub), false);
  assert.equal(made.key.pub !== undefined && asker.key.pub !== undefined && own.key.pub !== undefined, true);
  assert.deepEqual(RS.pendingOf(F).map((d) => d.pub).sort(), [second.devicePub, third.devicePub].sort(), 'the founder\'s list of who is waiting: the two that were not let in');
});

// ---- 3. a link made before the rule ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------
test('3. a link made BEFORE the rule stops adding people when the rule is set, and everyone already in stays and goes on writing', async () => {
  const w = await pocket({ name: 'before-the-rule', members: 2, before: true }), [g, h2] = w.joined, F = w.F;
  assert.ok(!w.link.startsWith('eodb-join:3:'), 'control: the standing link carries read and write');
  say(g, 'g before'); await makeUp(w, g, 'made up before the rule'); await sync(w.all);
  assert.equal(counts(F, 'g before'), true, 'control: a member counts'); assert.equal(counts(F, 'made up before the rule'), true, 'control: and, before the rule, a device a member makes up from the link counts');
  const was = writers(w); assert.equal(was.length, 5, 'founder, two members, the made-up device, and the link\'s own key');
  const set = await RS.setRule(F, 'add', 'founder'); assert.equal(set.renewed, true, 'the rule changed what a link gives: the standing link ended');
  await sync(w.all);
  say(g, 'g after'); say(h2, 'h after'); await sync(w.all);
  assert.equal(counts(F, 'g after') && counts(F, 'h after'), true, 'everyone who was in stays and goes on writing: the rule is for the people who come next');
  assert.equal(counts(F, 'g before'), true, 'and what they wrote stays');
  assert.equal(g.mirror, false, 'a member that was in is not turned into a reader');
  const eve = await open({ name: 'before-the-rule', join: w.link }); eve._link = w.link; await sync([eve, F]);
  say(eve, 'eve at the old link'); await sync([eve, F, g]);
  assert.equal(counts(F, 'eve at the old link'), false, 'someone who opens the OLD link now is not a writer');
  await makeUp(w, g, 'made up after the rule'); await sync(w.all);
  assert.equal(counts(F, 'made up after the rule'), false, 'and a member who still holds the old link can no longer make a device from it');
  assert.equal(await F.unshare(), true, 'a standing link exists after the change, so turning links off still finds one to turn off');
  const fresh = await F.share({ routes: w.routes }); assert.ok(fresh.startsWith('eodb-join:3:') && fresh !== w.link, 'the next link is read only');
  assert.equal((await RS.setRule(F, 'add', 'founder')).renewed, false, 'saying it again changes nothing, so nothing is ended');
});

// ---- 4. a link of a member's own ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
test('4. a link made for a member (the Pruner\'s design): refused when only the founder adds people, read only when each new person must be approved, and what it brings in can still be pruned with its sponsor', async () => {
  const legacy = await pocket({ name: 'sponsor-legacy', members: 1 });
  const lk = await legacy.F.sponsorLink({ routes: legacy.routes, for: legacy.joined[0].devicePub });
  assert.ok(lk.startsWith('eodb-join:2:'), 'control: with no rule a link for a member carries read and write, as it always did');
  const only = await pocket({ name: 'sponsor-founder', rules: { add: 'founder' }, members: 1 });
  await assert.rejects(only.F.sponsorLink({ routes: only.routes, for: only.joined[0].devicePub }), { code: 'MEMBER_LINKS_OFF' }, 'only the founder adds: no member gets a link of its own');
  const ap = await pocket({ name: 'sponsor-approve', rules: { add: 'approve' }, members: 1 }), [g] = ap.joined;
  const gl = await ap.F.sponsorLink({ routes: ap.routes, for: g.devicePub });
  assert.ok(gl.startsWith('eodb-join:3:'), 'members may pass a link on, and what comes in by it only looks');
  const p = await open({ name: 'sponsor-approve', join: gl }); p._link = gl; await sync([p, ap.F, g]);
  assert.equal(p.mirror, true); assert.ok(await forge(p, 'p forged') > 0); await sync([ap.F, p]); assert.equal(counts(ap.F, 'p forged'), false, 'it cannot change things until the founder says so');
  assert.deepEqual(Object.fromEntries(ap.F.lineage().map((l) => [l.pub, l.sponsors])), { [g.devicePub]: [null], [p.devicePub]: [g.devicePub] }, 'and the founder sees whose link it came in on');
  assert.deepEqual(RS.pendingOf(ap.F).map((d) => d.pub).sort(), [g.devicePub, p.devicePub].sort());
  const out = await ap.F.prune([g.devicePub]); assert.deepEqual(out.pruned.sort(), [g.devicePub, p.devicePub].sort(), 'pruning the member takes what came in on its link, as it did before there were rules');
});

// ---- 5. only the founder's word is a rule ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
test('5. a member cannot change a rule: it cannot say one, a rule entry it writes counts in the log and changes nothing, and a retraction of the founder\'s is not taken in', async () => {
  const w = await pocket({ name: 'guest-rules', rules: { add: 'members' }, members: 1 }), [g] = w.joined, F = w.F;
  assert.equal(g.mirror, false, 'control: in this pocket a member writes');
  await assert.rejects(RS.setRule(g, 'add', 'founder'), { code: 'NOT_FOUNDER' }); await assert.rejects(RS.letIn(g, F.devicePub), { code: 'NOT_FOUNDER' });
  const mine = F.view().find((e) => e.op === 'rule=' && e.body.rule === 'add'); assert.ok(mine, 'control: the founder\'s entry is there');
  g.append('rule=', { rule: 'add', value: 'founder' }); g.append('rule=', { rule: 'newDevice', value: 'read' }); g.append('retract', { of: mine.id, why: 'a member takes the founder\'s rule back' }); await sync(w.all);
  assert.ok(F.view().some((e) => e.op === 'rule=' && e.writer.startsWith('guest.') && e.ok), 'control: the member\'s rule entry reached the founder and the log counts it');
  assert.ok(g.raw().some((e) => e.kind === 'retract' && e.of.includes(mine.id)) && g.report().share.pending === 0, 'control: its retraction was sent');
  assert.equal(F.view().some((e) => e.op === 'retract' && e.writer.startsWith('guest.')), false, 'and refused');
  assert.deepEqual([RS.effectiveOf(F).add, RS.effectiveOf(F).newDevice, RS.effectiveOf(F).set.newDevice], ['members', 'write', false], 'but the rules are as the founder left them');
  assert.deepEqual([RS.effectiveOf(g).add, RS.effectiveOf(g).newDevice], ['members', 'write'], 'and a member reads the same');
  const next = await F.share({ routes: w.routes }); assert.ok(!next.startsWith('eodb-join:3:'), 'and the next link is made by the founder\'s rules, not the member\'s');
  assert.equal((await RS.setRule(F, 'add', 'approve')).renewed, true, 'control: the founder\'s own word does change things');
  assert.equal(RS.effectiveOf(F).add, 'approve');
});

// ---- 6. defaults in the account, copied once -------------------------------------------------------------------------------------------------------------------------------------------------------------------
test('6. the person\'s defaults live in their account\'s own log and are copied into a new pocket once: a pocket\'s own rule is never overwritten, and a device that is not the person\'s cannot set a default', async () => {
  relay ||= await startRelay({ port: 0 });
  const acct = await open({ name: 'acct-defaults' }), routes = [`relay:${relay.url}`];
  assert.deepEqual(RS.defaultsOf(acct), {}, 'nothing set: a new pocket starts at the founder-only default');
  const P1 = await open({ name: 'new-1' }); const plan1 = await RS.copyDefaults(acct, P1);
  assert.deepEqual(plan1, [{ rule: 'add', value: 'founder' }, { rule: 'newDevice', value: 'write' }]); assert.equal(R.arrivalOf(RS.effectiveOf(P1)), 'waits', 'a pocket that starts at the default is the real founder-only one');
  assert.ok((await P1.share({ routes })).startsWith('eodb-join:3:'), 'and its link carries read only');
  assert.deepEqual(await RS.copyDefaults(acct, P1), [], 'a second copy writes nothing');
  RS.setDefault(acct, 'add', 'approve'); RS.setDefault(acct, 'newDevice', 'read');
  assert.deepEqual([RS.defaultsOf(acct).add.value, RS.defaultsOf(acct).newDevice.value], ['approve', 'read']);
  assert.equal(RS.effectiveOf(P1).add, 'founder', 'a pocket that already has its rules is not changed by a later default');
  const P2 = await open({ name: 'new-2' }); await RS.setRule(P2, 'add', 'members');   // the founder chose this pocket's rule before the copy
  assert.deepEqual(await RS.copyDefaults(acct, P2), [{ rule: 'newDevice', value: 'read' }], 'only what the pocket has no word for is copied');
  assert.deepEqual([RS.effectiveOf(P2).add, RS.effectiveOf(P2).newDevice], ['members', 'read'], 'the pocket\'s own rule wins over the default');
  assert.ok(acct.view().filter((e) => e.op === 'rule=').every((e) => e.body.default === true) && !P2.view().some((e) => e.op === 'rule=' && e.body.default), 'the defaults are marked as defaults, and only in the account\'s log: what a pocket holds are its own rules');
  assert.deepEqual([RS.effectiveOf(acct).set.add, RS.effectiveOf(acct).set.newDevice], [false, false], 'and a default does not make rules for the account\'s own space');
  // a device that is not the person's cannot set one: it joined the account's space and has not been marked
  const link = await acct.share({ routes }), phone = await open({ name: 'acct-defaults', join: link }); await sync([acct, phone]);
  assert.equal(phone.mirror, false, 'control: the account\'s own space still lets its other devices write: a default made no rule here');
  RS.setDefault(phone, 'add', 'members'); await sync([phone, acct]);
  assert.ok(acct.view().some((e) => e.op === 'rule=' && e.writer.startsWith('guest.') && e.ok), 'control: the other device\'s entry is in the log');
  assert.equal(RS.defaultsOf(acct).add.value, 'approve', 'but it is not the person\'s word until they have marked that device as theirs');
  await assert.rejects(RS.copyDefaults(acct, phone), { code: 'NOT_FOUNDER' }, 'and a guest cannot give a space its rules');
});

// ---- 7. removal keeps who is waiting waiting and who was let in writing ---------------------------------------------------------------------------------------------------------------------------------------
test('7. taking a device out (a new key) keeps the one that was let in writing and the one that was not still unable to, and the founder\'s record of whose link it was', async () => {
  const w = await pocket({ name: 'removal', rules: { add: 'approve' }, members: 3 }), [yes, wait, out] = w.joined, F = w.F;
  const l = await F.sponsorLink({ routes: w.routes, for: wait.devicePub }); const kid = await open({ name: 'removal', join: l }); kid._link = l; await sync([...w.all, kid]);
  await RS.letIn(F, yes.devicePub); await sync([...w.all, kid]);
  say(yes, 'yes before'); await sync(w.all); assert.equal(counts(F, 'yes before'), true, 'control: let in, writing');
  assert.equal(F.devices().every((d) => d.ready), true, 'control: every device can be sent a new key');
  const key0 = await currentKey(F), done = await F.removeDevices([out.devicePub]); assert.deepEqual(done, { removed: 1, kept: 3, relocked: [], relockSkipped: 0 });
  assert.notEqual(await currentKey(F), key0, 'control: the key changed');
  await sync([F, yes, wait, kid], 4);
  say(yes, 'yes after'); await sync([F, yes, wait, kid], 3);
  assert.equal(counts(F, 'yes after'), true, 'the one that was let in still writes');
  assert.equal(yes.mirror, false);
  const sendNow = async (D, name) => { const e = core.weave(D._handle, { cell: 'INS·Figure', kind: 'ws', addr: `ws:${name}`, body: { id: name, name } }); I.signIds(D._handle, await keyOf(D), [e.id]); return (await Car.publish(D._handle, await carrierFor(relay, await currentKey(F)))).published; };
  assert.ok(await sendNow(wait, 'wait after') > 0); await sync([F, wait]); assert.equal(counts(F, 'wait after'), false, 'the one that was waiting is still only able to look');
  assert.deepEqual(RS.pendingOf(F).map((d) => d.pub).sort(), [wait.devicePub, kid.devicePub].sort(), 'and so is the one that came on its link');
  assert.deepEqual(Object.fromEntries(F.lineage().map((l) => [l.pub, l.sponsors])), { [yes.devicePub]: [null], [wait.devicePub]: [null], [kid.devicePub]: [wait.devicePub] }, 'who brought whom survives the removal');
});

// ---- 8. the words and the engine agree, for every pair of values ---------------------------------------------------------------------------------------------------------------------------------------------
test('8. for every pair of values the engine does what `arrivalOf` says (the screen says the same): writes at once, waits for the founder\'s yes, or only ever looks', async () => {
  const seen = [];
  for (const add of R.RULES.add.values) for (const newDevice of R.RULES.newDevice.values) {
    const w = await pocket({ name: `pair-${add}-${newDevice}`, rules: { add, newDevice }, members: 1 }), [D] = w.joined, F = w.F, claim = R.arrivalOf(RS.effectiveOf(F)), tag = `${add}/${newDevice}`;
    assert.ok(await forge(D, 'at the door') > 0, `${tag}: sent`); await sync(w.all);
    assert.ok((await readNames(relay, await currentKey(F))).includes('at the door'), `${tag}: control: it arrived`);
    assert.equal(counts(F, 'at the door'), claim === 'writes', `${tag}: the screen says "${claim}", and the founder ${counts(F, 'at the door') ? 'counted' : 'refused'} what a modified client wrote on arrival`);
    assert.equal(D.mirror, claim !== 'writes', `${tag}: and the device itself knows which it is`);
    assert.equal(RS.pendingOf(F).length, claim === 'waits' ? 1 : 0, `${tag}: waiting only when the screen says it waits`);
    if (claim !== 'writes') { await RS.letIn(F, D.devicePub); await sync(w.all); assert.ok(await forge(D, 'after the yes') > 0); await sync(w.all); assert.equal(counts(F, 'after the yes'), true, `${tag}: and the founder's yes always works`); assert.equal(RS.pendingOf(F).length, 0, `${tag}: and then nobody waits`); }
    seen.push(tag);
  }
  assert.equal(seen.length, 6, 'every pair was run');
});

// ---- 9. it survives closing and opening again ---------------------------------------------------------------------------------------------------------------------------------------------------------------
test('9. closing and opening again changes nothing: the founder\'s rules, a device that was let in, and one that was not', async () => {
  relay ||= await startRelay({ port: 0 });
  const fb = mk(), yb = mk(), wb = mk(), routes = [`relay:${relay.url}`], F = await open({ name: 'reopen' }, fb); await RS.setRule(F, 'add', 'founder'); await RS.setRule(F, 'newDevice', 'write');
  const link = await F.share({ routes }), yes = await open({ name: 'reopen', join: link }, yb), wait = await open({ name: 'reopen', join: link }, wb); await sync([F, yes, wait]);
  await RS.letIn(F, yes.devicePub); await sync([F, yes, wait]);
  assert.equal(yes.mirror, false); assert.equal(wait.mirror, true);
  for (const s of [F, yes, wait]) s.close();
  const F2 = await open({ name: 'reopen', tab: 'again' }, fb), yes2 = await open({ name: 'reopen', tab: 'again' }, yb), wait2 = await open({ name: 'reopen', tab: 'again' }, wb); await sync([F2, yes2, wait2]);
  assert.deepEqual([RS.effectiveOf(F2).add, RS.effectiveOf(F2).newDevice], ['founder', 'write']); assert.deepEqual([RS.effectiveOf(yes2).add, RS.effectiveOf(wait2).add], ['founder', 'founder'], 'a member reads the same');
  assert.equal(yes2.mirror, false, 'the one that was let in is still let in'); assert.equal(wait2.mirror, true, 'the one that was not still looks only');
  say(yes2, 'yes again'); await sync([F2, yes2, wait2]); assert.equal(counts(F2, 'yes again'), true);
  assert.deepEqual(RS.pendingOf(F2).map((d) => d.pub), [wait.devicePub]);
});
