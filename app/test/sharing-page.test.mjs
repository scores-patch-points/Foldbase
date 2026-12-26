// The Shared page and what is asked before something goes out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const raw = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (from, to) => { const a = raw.indexOf(from), b = raw.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return raw.slice(a, b); };
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();   // regex-ok: our own markup
function shared(engine = {}, more = {}) {
  const calls = [], ctx = vm.createContext({ U: { sel: 'shared' }, D: { docs: [], files: [] }, NETINV: [], window: {}, console, Date, calls, refreshInvites() {}, ic: () => '', esc: (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]),   // regex-ok: characters
    linkBase: () => 'https://x/', NO_LINK: 'no link here',   // the page's word on where a link opens (index.html linkBase): the web app, so the link buttons are on (simple-shell.test.mjs has the copy where they are off)
    personName: (d) => d.name || d.id, deviceScopeSuffix: () => '', confirm: (q) => { calls.push(q); return true; }, rulesDo: (f) => f(), snack: (t) => calls.push(t), refreshLog() {}, fold: () => ({}), render() {}, openSheet: (h) => calls.push(h),
    ENGINE: { role: 'founder', mirror: false, name: 'x', devices: () => [], members: () => [], openLinks: () => [], endLink: async (id) => { calls.push('end ' + id); return { ended: true }; }, letIn: (p) => calls.push('in ' + p), ...engine }, ...more });
  vm.runInContext(cut('const ONE_SPACE=', '\n'), ctx);   // the page's own switch, defined above that part
  vm.runInContext(cut('/* ---- the simple shell', '/* ---- end of the simple shell ---- */'), ctx);
  return { calls, run: (c) => vm.runInContext(c, ctx) };
}

test('a link that is out is on the page with nothing remembered, and can be ended there', async () => {
  const s = shared({ openLinks: () => [{ id: 'e1', kind: 'edit', name: '', until: '2999-01-04T12:00:00.000Z', write: true }, { id: 'f1', kind: 'file', name: 'pass<port>.jpg', until: null }] }, { docLinksOut: () => [{ id: 'd"1', name: 'Plan' }] });
  const h = s.run('vShared()'), t = text(h);
  assert.match(t, /Link that can edit Opens everything until .*January/); assert.match(t, /File: pass&lt;port&gt;.jpg/); assert.match(t, /Document: Plan/); assert.ok(!t.includes('Nobody else has access'));
  assert.ok(h.includes("endLinkAsk('e1')") && h.includes('docLinkOff(&quot;d\\&quot;1&quot;)'));
  await s.run("endLinkAsk('e1')"); assert.ok(s.calls.includes('end e1'));
  assert.match(text(shared().run('vShared()')), /Nobody else has access/);
});

test('what a newcomer can still find is said before the buttons that make the link', () => {
  const h = shared().run('vShared()'), at = h.indexOf('earlier versions and deleted things'); assert.ok(at > 0 && at < h.indexOf('shareInvite('));
  assert.ok(cut('async function shareInvite(', '\n/** the link just made').includes('OLDTOO'));
});

test('a device that came in view only has "Let it edit" on its row, mine or not; an assistant and a server do not', () => {
  const devices = () => [{ id: 'a', pub: 'PA', name: 'Phone', mirror: true }, { id: 'b', pub: 'PB', name: 'Tablet', mirror: true }, { id: 'c', pub: 'PC', name: 'Ann' }, { id: 'd', pub: 'PD', name: 'AI', mirror: true, assistant: true }, { id: 'e', pub: 'PE', name: 'NAS', mirror: true, alwaysOn: true }];
  const s = shared({ devices, members: () => [{ pub: 'PB', mine: true }] }), h = s.run('vShared()');
  for (const p of ['PA', 'PB']) assert.ok(h.includes(`letItEdit('${p}')`), p);
  for (const p of ['PC', 'PD', 'PE']) assert.ok(!h.includes(`letItEdit('${p}')`), p);
  s.run("letItEdit('PA')"); assert.ok(s.calls.includes('in PA'));
});

test('adding my device, inviting a person and sharing one thing are three different things on the page', () => {
  const s = shared(), t = text(s.run('vShared()')); for (const w of ['Let a person into all of it', 'One document', 'One file']) assert.ok(t.includes(w), w);
  s.run('D.docs=[{id:"d1",title:"Plan",kind:"doc"}];shareOne(true)'); assert.ok(s.calls.at(-1).includes('docLinkCopy(SHARE_ONE[0].id)') && s.calls.at(-1).includes('Plan'));
  const guest = shared({ role: 'guest' }).run('vShared()'); assert.ok(!guest.includes('shareInvite(') && !guest.includes('shareOne(false)'), 'a guest is not offered what only the maker can do');
});

test('a link that opens everything is named, and never drawn as a picture', async () => {
  assert.match(cut('async function showSignIn(', '\n'), /They will see this name too/);
  const c = vm.createContext({ QRCodeLib: { toString: async () => 'drawn' }, encodeURIComponent, Error, String }); vm.runInContext(cut('const opensAll=', '\nfunction contrastOn'), c);
  for (const t of ['https://foldbase.org/#join=eodb-join:2:abc', 'eodb-join:3:abc', 'https://foldbase.org/#pjoin=abc']) await assert.rejects(vm.runInContext('qrUrl', c)(t, {}), /not shown as a picture/);
  assert.ok((await vm.runInContext('qrUrl', c)('https://foldbase.org/#p=abc', {})).endsWith('drawn'));
});

/* ---- photos ---- */
const photo = vm.createContext({ TextDecoder, Uint8Array }); vm.runInContext(cut('const u16=(b,o,le=true)', '\n') + '\n' + cut('function photoPlaces(b){', '\nfunction readImageHeader('), photo);
const places = (b) => vm.runInContext('photoPlaces', photo)(b), without = (b) => vm.runInContext('withoutPlace', photo)(b);
function jpeg({ le = false, gps = true, xmp = '' } = {}) {   // camera data with which way up it is, and a place
  const t = Buffer.alloc(200), w16 = (v, o) => (le ? t.writeUInt16LE(v, o) : t.writeUInt16BE(v, o)), w32 = (v, o) => (le ? t.writeUInt32LE(v, o) : t.writeUInt32BE(v, o)), row = (o, tag, type, n, v) => { w16(tag, o); w16(type, o + 2); w32(n, o + 4); w32(v, o + 8); };
  t.write(le ? 'II' : 'MM', 0, 'latin1'); w16(42, 2); w32(8, 4); w16(gps ? 2 : 1, 8); row(10, 0x0112, 3, 1, 0); w16(6, 18); if (gps) { row(22, 0x8825, 4, 1, 60); w16(2, 60); row(62, 2, 5, 3, 100); row(74, 4, 5, 3, 124); for (let i = 0; i < 6; i++) { w32(37 + i, 100 + i * 8); w32(1, 104 + i * 8); } }
  const seg = (body) => Buffer.concat([Buffer.from([0xFF, 0xE1, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
  return new Uint8Array(Buffer.concat([Buffer.from([0xFF, 0xD8]), seg(Buffer.concat([Buffer.from('Exif\0\0'), t])), xmp ? seg(Buffer.from(xmp)) : Buffer.alloc(0), Buffer.from([0xFF, 0xDA, 0, 2, 1, 2, 3, 0xFF, 0xD9])]));
}
test('a photo\'s place is found in either byte order and in its text, and is gone after it is removed, with the picture and its orientation as they were', () => {
  for (const o of [{ le: true }, { le: false }, { gps: false, xmp: '<x exif:GPSLatitude="37,46.5N" exif:GPSLongitude="122,25W" tiff:Make="Cam"/>' }, { gps: false, xmp: "<x exif:GPSLatitude='37,46.5N'/>" }]) {
    const b = jpeg(o), c = without(b); assert.ok(places(b).length, JSON.stringify(o)); assert.equal(places(c).length, 0); assert.equal(c.length, b.length);
    assert.deepEqual([...c.slice(-9)], [...b.slice(-9)]); assert.deepEqual([...c.slice(12, 34)], [...b.slice(12, 34)], 'which way up it is');
    assert.ok(!Buffer.from(c).toString('latin1').includes('37,46'));
  }
  assert.equal(places(jpeg({ gps: false })).length, 0); assert.equal(places(new Uint8Array(Buffer.from('II*\0 not a photo at all'))).length, 0);
});

test('a photo with a place is not sent before the person says how', async () => {
  const sent = [], asked = [], said = [], ctx = vm.createContext({ TextDecoder, Uint8Array, BLOBS: new Map([['h', { bytes: jpeg() }], ['plain', { bytes: jpeg({ gps: false }) }]]), D: { files: [] }, U: {}, navigator: {}, snack: (t) => said.push(t), ic: () => '', render() {}, openSheet: (h) => asked.push(h), shareFileLink: async (h, b) => { sent.push([h, b]); return 'u'; }, sendShare: async () => true });
  vm.runInContext(cut('const u16=(b,o,le=true)', '\n') + '\n' + cut('function photoPlaces(b){', '\nfunction readImageHeader(') + '\n' + cut('async function shareFile(hash,place){', '\n/* ----'), ctx);
  const share = (...a) => vm.runInContext('shareFile', ctx)(...a);
  await share('h'); assert.equal(sent.length, 0); assert.match(asked[0], /says where it was taken/);
  await share('h', 'off'); assert.equal(places(sent[0][1]).length, 0); await share('h', 'on'); assert.equal(sent[1][1], null); await share('plain'); assert.equal(sent.length, 3); assert.equal(asked.length, 1);
  assert.match(said.at(-1), /Link copied/, 'said where the person is, not only on the file\'s own page');
  ctx.sendShare = async () => false; await share('plain'); assert.equal(said.at(-1), 'Link ready', 'not called copied when it was not');
  ctx.shareFileLink = async () => { throw new Error('no answer'); }; await share('plain'); assert.equal(said.at(-1), 'no answer');
});
