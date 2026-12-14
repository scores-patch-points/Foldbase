// The account log kept and shared (account-store.mjs): a private space of the person's own devices carries it, so it is saved on every device and reaches the others by the sync a space
// already has. M1's gate, end to end on real devices: add a second device (by marking it as the person's, the step Foldbase already asks for), revoke it, and a pocket someone else
// founded takes it out.
// What would show it wrong: a device added without the person marking it; an agreement with a bad proof, or one made out to another device, adding anyone; a device that merely joined
// starting a rival account; the log being lost on a restart; the account space being opened to other people; a revoked device acting; the signing method used for anything but an
// account statement; a device key, the account id, or a binding turning up in the pocket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as H from '../hyphae/index.mjs';
import { honorAsks } from '../keys/con-figure/account-pockets.mjs';
import vm from 'node:vm';
import * as NetUI from '../network-ui.mjs';
import { createAccount, accountOf, stateOf, offerJoin, sponsorJoins, bindPocket, revokeDevice, devices, tendAccount, records, signerOf } from '../keys/ins-pattern/account-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const relays = [], spaces = [];
test.after(async () => { for (const s of spaces) try { s.close(); } catch (e) { /* already closed */ } for (const r of relays) await r.close().catch(() => {}); });
const open = async (extra = {}, stores = mk()) => { const s = await openSpace({ name: 'Foldbase', ...stores, cells, autosync: false, syncMs: 3_600_000, ...extra }); spaces.push(s); return s; };

/** a space with a founder and `n` more devices over a relay: `all` and `sync` drive them by hand */
async function room(n, { passphrase = 'pw' } = {}) {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const stores = Array.from({ length: n + 1 }, mk), founder = await open({ passphrase, iterations: 1000 }, stores[0]), link = await founder.share({ routes: [`relay:${rl.url}`] }); await founder.settle();
  const others = []; for (let i = 0; i < n; i++) others.push(await open({ join: link, passphrase: `${passphrase}${i + 2}`, iterations: 1000 }, stores[i + 1]));
  const all = [founder, ...others], sync = async () => { for (let r = 0; r < 3; r++) for (const s of all) await s.syncOnce(); };
  await sync(); return { founder, others, all, sync, stores };
}
/** the person compares the new device's code on the first device and marks it as theirs: the one step */
const markMine = async (founder, dev) => { assert.equal(await founder.verifyMember(dev.devicePub, await dev.myCode()), true); founder.markMine(dev.devicePub); };

test('1. the account is started in a private space and reaches the person\'s other device by the space\'s own sync', async () => {
  const { founder: D1, others: [D2], sync } = await room(1);
  const rec = createAccount(D1);
  assert.equal(D1.audience(), 'me');
  assert.equal(accountOf(D1), rec.id);
  assert.equal(accountOf(D2), null, 'not yet there');
  await sync();
  assert.equal(accountOf(D2), rec.id, 'the other device reads the same account');
  assert.deepEqual(H.activeNodes(stateOf(D2)), [D1.devicePub]);
  assert.throws(() => createAccount(D1), (e) => e.code === 'HAS_ACCOUNT');
  assert.throws(() => createAccount(D2), (e) => e.code === 'NOT_FOUNDER');
});

test('2. THE ONE STEP: marking a device as the person\'s adds it to the account, and nothing else is asked', async () => {
  const { founder: D1, others: [D2], sync } = await room(1);
  createAccount(D1); await sync();
  assert.deepEqual(offerJoin(D2), [D1.devicePub], 'the new device agrees to join, to the one device that could add it');
  assert.deepEqual(offerJoin(D2), [], 'once'); await sync();
  assert.deepEqual(sponsorJoins(D1), [], 'an agreement alone adds nobody: the person has not marked the device');
  await markMine(D1, D2);
  assert.deepEqual(sponsorJoins(D1), [D2.devicePub]);
  assert.deepEqual(sponsorJoins(D1), [], 'once'); await sync();
  const st = stateOf(D2);
  assert.deepEqual(new Set(H.activeNodes(st)), new Set([D1.devicePub, D2.devicePub]), 'and the new device sees itself in the account');
  assert.equal(st.nodes.get(D2.devicePub).sponsor, D1.devicePub);
  assert.deepEqual(devices(D2).map((d) => [d.self, d.status]).sort(), [[false, 'active'], [true, 'active']]);
});

test('3. the log is saved: a device that is closed and opened again from its storage has the account', async () => {
  const { founder: D1, others: [D2], sync, stores } = await room(1);
  createAccount(D1); await sync(); offerJoin(D2); await sync(); await markMine(D1, D2); sponsorJoins(D1); await sync();
  const want = JSON.stringify(stateOf(D2).nodes.size) + [...stateOf(D2).counted.keys()].sort().join();
  await D2.settle(); D2.close();
  const again = await open({ tab: 'again', passphrase: 'pw2', iterations: 1000 }, stores[1]);
  assert.equal(accountOf(again), accountOf(D1));
  assert.equal(JSON.stringify(stateOf(again).nodes.size) + [...stateOf(again).counted.keys()].sort().join(), want);
  await D1.settle(); D1.close();
  assert.equal(accountOf(await open({ tab: 'again', passphrase: 'pw', iterations: 1000 }, stores[0])), accountOf(again), 'and so does the first');
});

test('4. a device that merely joined cannot start a rival account, add itself, or be added by an agreement that does not check', async () => {
  const { founder: D1, others: [D2, D3], sync } = await room(2);
  const rival = H.found(signerOf(D2)); D2.append('acct-rec+', rival);        // D2 writes its own founding record first
  await sync();
  const real = createAccount(D1); await sync();
  assert.equal(accountOf(D1), real.id, 'the first record by a device the person owns is the account: D2\'s is not');
  assert.equal(accountOf(D3), real.id);
  // D3 offers, but a bad proof and an agreement made out to another device do nothing, and D3 is not marked
  const st = stateOf(D1);
  D3.append('acct-join+', { acct: st.acct, node: D3.devicePub, sponsor: D1.devicePub, proof: 'f'.repeat(128) });
  D3.append('acct-join+', { acct: st.acct, node: D3.devicePub, sponsor: D2.devicePub, proof: H.consent(st.acct, D2.devicePub, signerOf(D3)) });
  await sync();
  await markMine(D1, D3);                                                       // even marked, the bad proof adds nobody
  assert.deepEqual(sponsorJoins(D1), [], 'the proof did not check');
  assert.deepEqual(sponsorJoins(D2), [], 'D2 is not in the account, and the agreement made out to it is not D2\'s to use');
  offerJoin(D3); await sync();                                                  // now a real one, to each active device
  assert.deepEqual(sponsorJoins(D1), [D3.devicePub]);
});

test('5. THE GATE, end to end: a device added by marking it is revoked in the account, and the pocket someone else founded takes it out', async () => {
  const acct = await room(1), pocket = await room(2, { passphrase: 'bob' });
  const [D1, D2] = acct.all, [Bob, P1, P2] = pocket.all;
  createAccount(D1); await acct.sync(); offerJoin(D2); await acct.sync(); await markMine(D1, D2); sponsorJoins(D1); await acct.sync();
  // each device is in Bob's pocket under a key of its own there, and binds it to the account
  assert.deepEqual((await tendAccount(D1, [P1])).bound, [P1.devicePub]);
  assert.deepEqual((await tendAccount(D2, [P2])).bound, [P2.devicePub]);
  await acct.sync();
  assert.deepEqual(new Set(stateOf(D1).pocketNodes.keys()), new Set([P1.devicePub, P2.devicePub]), 'both bindings reached both devices');
  // they pair inside the pocket (the younger offers, the elder completes), with no input
  await pocket.sync(); await tendAccount(D2, [P2]); await pocket.sync(); await tendAccount(D1, [P1]); await pocket.sync();
  const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
  P2.append('ws+', { id: 'a', name: 'from the second device' }); await pocket.sync();
  assert.ok(names(Bob).includes('from the second device'), 'while it belongs it writes like any device');

  revokeDevice(D1, D2.devicePub); await acct.sync();                            // the person\'s one step
  assert.equal(stateOf(D2).nodes.get(D2.devicePub).status, 'revoked');
  const r = await tendAccount(D1, [P1]);
  assert.deepEqual(r.pockets[0].asked, [P2.devicePub], 'the first device asks the founder to remove the second\'s node');
  assert.match((await tendAccount(D2, [P2])).pockets[0].refused, /itself revoked/, 'a revoked device does not act for the account');
  await pocket.sync();
  assert.deepEqual(await honorAsks(Bob), { removed: [P2.devicePub] }, 'the founder, who is nowhere in the account, checks two signatures and removes it');
  P2.append('ws+', { id: 'b', name: 'after revoke' }); write(Bob, 'new work'); await pocket.sync();
  assert.ok(!names(Bob).includes('after revoke'), 'what it writes now counts for nobody');
  assert.ok(names(P1).includes('new work') && !names(P2).includes('new work'), 'the first device carries on, the second receives nothing');
  // and nothing of the account is in Bob\'s pocket
  const st = stateOf(D1), dump = JSON.stringify(Bob.view()) + JSON.stringify(Bob.viewAll());
  for (const secret of [D1.devicePub, D2.devicePub, st.acct]) assert.equal(dump.includes(secret), false);
});
const write = (s, n) => s.append('ws+', { id: n.replace(/ /g, '-'), name: n });

test('6. the account space is never opened to other people once it holds the list of devices', async () => {
  const { founder: D1 } = await room(0);
  assert.equal(await D1.setAudience('others'), 'others', 'before there is an account it can be');
  await D1.setAudience('me'); createAccount(D1);
  await assert.rejects(() => D1.setAudience('others'), (e) => e.code === 'HOLDS_MAIL', 'after, it cannot: anyone who joined would read every device key');
});

test('7. an account is only made in a space for the person\'s own devices', async () => {
  const { founder: D1 } = await room(0);
  await D1.setAudience('others');
  assert.throws(() => createAccount(D1), (e) => e.code === 'NOT_PRIVATE');
});

test('8. the engine signs a record about this device and its account, and nothing else', async () => {
  const { founder: D1, others: [D2] } = await room(1), rec = createAccount(D1), id = (c) => c.repeat(64);
  const me = D1.devicePub, other = D2.devicePub, line = (o) => ['hyphae-account/1', o.op ?? 'add', o.acct ?? rec.id, o.prev ?? id('a'), o.node ?? other, o.by ?? me, o.label ?? '', o.proof ?? id('b') + id('c'), o.kept ?? ''].join('\n');
  assert.ok(D1.signStatement(line({})), 'an account record it writes as this device');
  for (const [why, text] of [
    ['a record in another device\'s name', line({ by: other })],
    ['an unknown operation', line({ op: 'grant' })],
    ['a label with a line in it', line({ label: 'a\nb' })],
    ['a label too long', line({ label: 'x'.repeat(401) })],
    ['a citation that is not an id', line({ prev: 'nope' })],
    ['a proof of the wrong length', line({ proof: 'ab' })],
    ['a keptThrough that is not a number', line({ kept: 'many' })],
    ['an extra line', `${line({})}\nmore`],
    ['an agreement to join as another device', ['hyphae-account-join/1', rec.id, other, me].join('\n')],
    ['a pharos signature text', `pharos-sig/1\nlog\n${id('d')}`],
  ]) assert.throws(() => D1.signStatement(text), (e) => e.code === 'NOT_A_STATEMENT', why);
  assert.ok(D1.signStatement(['hyphae-account-join/1', rec.id, me, other].join('\n')), 'an agreement to join, as this device');
});

test('9. a device added to the account can bind its pockets, and a device that is not cannot', async () => {
  const { founder: D1, others: [D2], sync } = await room(1), p = await room(0);
  createAccount(D1); await sync();
  assert.throws(() => bindPocket(D2, p.founder), (e) => e.code === 'NOT_IN_ACCOUNT', 'D2 has not been added');
  assert.ok(bindPocket(D1, p.founder)); assert.equal(bindPocket(D1, p.founder), null, 'once');
  assert.equal(records(D1).filter((r) => r.op === 'bind').length, 1);
});

// THE PICTURE for adding another of my own devices (network-ui.mjs accountAddHtml, drawn by the page's own qrFor over the vendored QR generator): with the REAL link a real device makes, and the page's
// own accountAdd, qrUrl and qrFor lifted out of index.html and run against the real generator, so what is tested is what ships (including that the page hands its picture-maker in). The link is a
// bearer secret: it is read here only to compare, never printed.
const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
const pageLine = (start) => { const l = page.split('\n').find((x) => x.startsWith(start)); assert.ok(l, `the page still has: ${start}`); return l; };
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));   // regex-ok: escaping markup characters, not language
/** the page's own accountAdd run on `E` (it records the link E.share makes for it), against the real generator: gives what the page put in the sheet */
function pageAdds(E, routes) {
  const sheets = [], made = []; let next = 0;
  const ctx = vm.createContext({ window: {}, self: {}, TextEncoder, TextDecoder, encodeURIComponent, esc, ic: () => '', EODB_NETUI: NetUI, ACCT: {}, render: () => {}, ENGINE: { shareRoutes: () => routes },
    acctEngine: () => ({ share: async (o) => { const l = await E.share(o); made.push(l); return l; } }), openSheet: (h) => sheets.push(h) });
  vm.runInContext(fs.readFileSync(path.join(here, '..', 'vendor', 'qrcode.js'), 'utf8'), ctx);
  vm.runInContext([pageLine('async function qrUrl('), pageLine('async function qrFor('), pageLine('async function accountAdd(')].join('\n'), ctx);
  return { add: async () => { await ctx.accountAdd(); return { sheet: sheets[next++], link: made[made.length - 1], acct: ctx.ACCT }; }, gen: ctx.QRCodeLib, qr: ctx.qrFor };
}
const { accountAddHtml, COPY } = NetUI;
const SVG_PREFIX = 'data:image/svg+xml;charset=utf-8,';
const OPTS = { type: 'svg', margin: 2, width: 560, errorCorrectionLevel: 'M' };   // what qrFor asks first (index.html); its second try is level L

test('10. the link a real device makes for adding another is drawn as one picture, of exactly that link, and nowhere else but the text box', async () => {
  const E = await open({ passphrase: 'pw', iterations: 1000 }), p = pageAdds(E, ['relay:https://eodb.prometheoid.workers.dev']), { sheet: html, link, acct } = await p.add();
  assert.equal(acct.error, undefined, 'the page made the sheet without an error'); assert.match(link, /^eodb-join:2:/);   // regex-ok: a link's prefix
  const img = html.match(/<img\b[^>]*>/g) || [];   // regex-ok: reading our own rendered markup
  assert.equal(img.length, 1, 'a picture was drawn'); const src = img[0].match(/\bsrc="([^"]*)"/)[1];   // regex-ok: same
  assert.ok(src.startsWith(SVG_PREFIX)); const svg = decodeURIComponent(src.slice(SVG_PREFIX.length));
  assert.equal(svg, await p.gen.toString(link, OPTS), 'the picture is the generator\'s own drawing of exactly this link');
  assert.notEqual(svg, await p.gen.toString(link + 'x', OPTS), 'and a different link would have drawn a different picture');
  const made = p.gen.create(link, { errorCorrectionLevel: 'M' });
  assert.deepEqual(Buffer.concat(made.segments.map((sg) => Buffer.from(sg.data))), Buffer.from(link, 'utf8'), 'the bytes the generator was given are the link\'s own, in order');
  assert.match(svg, new RegExp(`viewBox="0 0 ${made.modules.size + 4} ${made.modules.size + 4}"`), 'every module of the code is in the picture, with its quiet margin');   // regex-ok: matching generated markup
  assert.ok(!svg.includes(link) && !src.includes(link) && !decodeURIComponent(src).includes(link), 'the link is drawn as squares, not written in the picture');
  assert.equal(html.split(link).length - 1, 1, 'the text link is in the sheet once');
  assert.ok(html.replace(/<textarea\b[\s\S]*<\/textarea>/, '').indexOf(link.slice(12, 40)) < 0, 'and in nothing but the text box');   // regex-ok: reading our own rendered markup
});

test('11. a link too long for any picture (earlier keys make one grow) is still shown as text, with a plain word that there is no picture', async () => {
  const { qr, gen } = pageAdds(null, []), long = `eodb-join:2:${Buffer.from(Array.from({ length: 2400 }, (_, i) => (i * 37 + 11) & 255)).toString('base64url')}`;   // 3,212 characters, of mixed case: about what a link with the 32 earlier keys a device may keep measured as (3,198); capital letters alone would be packed tighter and fit
  await assert.rejects(gen.toString(long, { ...OPTS, errorCorrectionLevel: 'L' }), /too big/i, 'the generator itself says it does not fit');   // regex-ok: the generator's own error text, not language
  const html = await accountAddHtml(long, { esc, ic: () => '', qr });
  assert.ok(!/<img\b/.test(html), 'no picture');   // regex-ok: reading our own rendered markup
  assert.equal(html.split(long).length - 1, 1, 'the text link is there'); assert.ok(html.includes(COPY.account.addNoPicture), 'and the sheet says there is no picture');
});
