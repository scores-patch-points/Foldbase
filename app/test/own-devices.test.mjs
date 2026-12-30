// Only our relays and a person's own devices carry their browsing; their own computer as the way out, through our relay, which sees no site; and what our relay keeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import dgram from 'node:dgram';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { usePure, generateKey, signBytes } from '../vendor/pharos/identity-pure.mjs';
import { serve } from '../pipe/server.mjs';
import { relayHop, ownHop, ownDevices, NOT_OURS } from '../browse-hops.mjs';
import { homeEnd, homeThrough, homeTag, homeSays, inside } from '../home-line.mjs';
import { vetRoute } from '../route-policy.mjs';

usePure();
Object.assign(globalThis, { window: globalThis, location: { protocol: 'https:', hostname: 'app.example', host: 'app.example', origin: 'https://app.example', href: 'https://app.example/' } });
const SN = await import('../sealed-net.mjs');
const skip = typeof WebSocket === 'function' ? false : 'no WebSocket in this Node';
const closers = []; test.after(async () => { for (const c of closers.reverse()) await c(); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const OURS = 'wss://matrix.foldbase.org/pipe/', STRANGER = 'wss://stranger.example/pipe/', enc = (s) => new TextEncoder().encode(s);
const person = () => { const k = generateKey(); return { pub: k.pub, sign: (t) => signBytes(k.priv, enc(t)) }; };
const acct = 'a'.repeat(64), phone = person(), home = person(), stranger = person(), own = [phone.pub, home.pub];
class Page extends WebSocket { constructor(u) { super(u, { headers: { Origin: 'https://app.example' } }); } }   // a page names its origin; a program does not

test('only our relays, this computer and the person\u2019s own devices carry browsing, however a hop was set', { skip }, async () => {
  assert.equal(relayHop(OURS), true); assert.equal(relayHop(STRANGER), false); assert.equal(relayHop('ws://localhost:8852/pipe/'), true); assert.equal(relayHop('ws://matrix.foldbase.org/pipe/'), false);
  assert.equal(SN.pipes({ EODB_PIPE_WIDE: STRANGER }), 0, 'a relay not on the list is no line'); assert.equal(SN.pipes({ EODB_PIPE_WIDE: OURS }), 1);
  const refused = async (set) => { Object.assign(globalThis, { EODB_PIPE_WIDE: OURS, EODB_PIPE_SECOND: '', EODB_RELAYS: undefined, ...set }); await assert.rejects(SN.siteSession(), (e) => e.message === NOT_OURS, JSON.stringify(set)); };
  await refused({ EODB_PIPE_SECOND: STRANGER });
  await refused({ EODB_RELAYS: [{ at: STRANGER, by: 'Somebody' }, { at: 'wss://another.example/pipe/', by: 'Somebody else' }] });
  await refused({ EODB_PIPE_WIDE: STRANGER, EODB_RELAYS: [] });
  // the way out: only a device of the person's own account, and only when chosen
  const chosen = (h) => SN.homeOf({ EODB_PIPE_WIDE: OURS, EODB_HOME: h && { acct, me: phone.pub, own, sign: phone.sign, ...h } });
  assert.equal(chosen(null), null, 'off unless turned on'); assert.ok(chosen({ home: home.pub })); assert.equal(chosen({ home: stranger.pub }), null); assert.equal(chosen({ home: phone.pub }), null, 'not itself');
  assert.equal(SN.homeOf({ EODB_PIPE_WIDE: STRANGER, EODB_HOME: { acct, me: phone.pub, own, sign: phone.sign, home: home.pub } }), null, 'and only through our relay');
  assert.deepEqual(ownDevices([{ pub: 'x', status: 'active' }, { pub: 'y', status: 'revoked' }, { pub: 'z', status: 'active', recovery: true }]), ['x']); assert.equal(ownHop(home.pub, own, phone.pub), true);
  for (const origin of ['link', 'log']) for (const uri of ['pipe:wss://stranger.example/pipe/', 'wss://stranger.example/pipe/', 'exit:stranger.example', 'home:' + stranger.pub]) assert.equal(vetRoute(uri, { origin }).ok, false, `${origin} ${uri}`);
});

/** a relay with --homes behind a watcher of every byte to and from it; an echo for a site */
async function scene() {
  const R = await serve({ homes: true, origins: ['https://app.example'] }); closers.push(R.close);
  const wire = [], lines = [], watch = net.createServer((c) => { const s = net.connect(R.port, '127.0.0.1'), line = []; lines.push(line); c.on('data', (d) => { wire.push(d); line.push(d); s.write(d); }); s.on('data', (d) => { wire.push(d); line.push(d); c.write(d); }); c.on('error', () => {}); s.on('error', () => {}); c.on('close', () => s.destroy()); s.on('close', () => c.destroy()); });
  await new Promise((r) => watch.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { watch.close(r); watch.unref(); }));
  const echo = net.createServer((c) => { c.on('data', (d) => c.write(Buffer.concat([Buffer.from('site says '), d]))); c.on('error', () => {}); }); await new Promise((r) => echo.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => echo.close(r)));
  const dialed = [], dial = (where, { data, end }) => new Promise((resolve) => { dialed.push(where); const s = net.connect(echo.address().port, '127.0.0.1'); s.on('connect', () => resolve({ send: (u8) => s.write(u8), close: () => s.destroy() })); s.on('data', (d) => data(new Uint8Array(d))); s.on('close', end); s.on('error', () => resolve(null)); });
  return { relay: `ws://127.0.0.1:${watch.address().port}/`, wire, lines, dialed, dial };
}
/** the phone's end, as the sealed-line library uses it: -> { said, error, missed } */
function phoneAsks(Hop, where, words) {
  return new Promise((resolve) => {
    const h = new Hop(`wss://home.invalid/${where}`), said = []; let missed = false;
    h.onopen = () => h.send(enc(words)); h.onmessage = (e) => { said.push(Buffer.from(e.data).toString()); h.close(); resolve({ said: said.join('') }); };
    h.onerror = () => resolve({ error: true, missed: Hop.missedNow?.() }); h.onclose = () => resolve({ said: said.join(''), closed: true });
    setTimeout(() => resolve({ timeout: true }), 15000).unref();
  });
}
const phoneOf = (relay, who, o = {}) => { let missed = false; const Hop = homeThrough({ relay, acct, home: home.pub, me: who.pub, sign: who.sign, own: () => own, WS: Page, ms: 8000, missed: (why) => { missed = why; }, ...o }); Hop.missedNow = () => missed; return Hop; };

test('through the person\u2019s own computer: the relay joins the two and sees no site; a stranger at either end is refused; an absent computer is said', { skip, timeout: 60000 }, async () => {
  const { relay, wire, dialed, dial } = await scene();
  const off = await phoneAsks(phoneOf(relay, phone), 'quiet-site.example:443', 'hello'); assert.equal(off.error, true); assert.equal(off.missed, 'off', 'no computer waiting: the page is told, not sent elsewhere');
  const end = homeEnd({ relay, acct, me: home.pub, sign: home.sign, own: () => own, dial, WS: WebSocket, waiting: 2, againMs: 100 }); closers.push(() => end.stop()); await wait(500);
  const got = await phoneAsks(phoneOf(relay, phone), 'quiet-site.example:443', 'what they read'); assert.equal(got.said, 'site says what they read', JSON.stringify(got));
  assert.deepEqual(dialed, ['quiet-site.example:443'], 'the computer opened the site');
  const all = Buffer.concat(wire); assert.ok(all.length > 200, 'the wire was watched'); for (const w of ['quiet-site', 'what they read', 'site says']) assert.ok(!all.includes(w), `the relay carried "${w}" in the clear`);
  const strange = await phoneAsks(phoneOf(relay, stranger), 'quiet-site.example:443', 'let me in'); assert.ok(strange.error || strange.closed && !strange.said, JSON.stringify(strange)); assert.equal(dialed.length, 1, 'a stranger\u2019s phone opens nothing');
  await wait(300); const again = await phoneAsks(phoneOf(relay, phone), 'quiet-site.example:443', 'more'); assert.equal(again.said, 'site says more', 'and the computer still waits for its own');
});

test('a relay that puts somebody else at the computer\u2019s place is refused by the phone, which says so', { skip, timeout: 60000 }, async () => {
  const { relay } = await scene(), tag = await homeTag(acct, home.pub);
  let heard = 0;
  for (const [dev, signer] of [[stranger.pub, stranger], [home.pub, stranger]]) {   // a stranger's key; the computer's key with a stranger's signature
    const fake = new WebSocket(`${relay}home/${tag}`); fake.binaryType = 'arraybuffer'; await new Promise((r) => { fake.onopen = r; });
    fake.onmessage = async (e) => { heard++; const hello = JSON.parse(Buffer.from(e.data).toString()), mine = await inside.fresh(), k = await inside.keysOf(mine, hello.eph, tag, hello.eph, mine.pub);
      fake.send(enc(JSON.stringify({ eph: mine.pub }))); fake.send(await inside.oneWay(k.down).seal(enc(JSON.stringify({ dev, sig: signer.sign(homeSays(tag, mine.pub, hello.eph, dev)) })))); };
    const r = await phoneAsks(phoneOf(relay, phone), 'quiet-site.example:443', 'secret'); assert.ok(r.error && !r.said, JSON.stringify(r)); assert.equal(r.missed, 'other', 'not "did not answer": something else did'); fake.close();
  }
  assert.equal(heard, 2, 'the phone did reach each one');
  const gone = await phoneAsks(phoneOf(relay, phone, { own: () => [phone.pub] }), 'quiet-site.example:443', 'x'); assert.equal(gone.missed, 'account', 'a computer no longer in the account is said as that');
});

test('the relay sees neither device\u2019s key, nor how long the site\u2019s name is', { skip, timeout: 60000 }, async () => {
  const { relay, lines, dialed, dial } = await scene();
  const end = homeEnd({ relay, acct, me: home.pub, sign: home.sign, own: () => own, dial, WS: WebSocket, waiting: 2, againMs: 100 }); closers.push(() => end.stop()); await wait(500);
  const sizes = [];
  for (const where of ['a.example:443', 'a-much-longer-name-of-a-quiet-site.example:443']) {
    const got = await phoneAsks(phoneOf(relay, phone), where, 'same words'); assert.equal(got.said, 'site says same words', JSON.stringify(got)); await wait(300);
    const via = lines.filter((l) => Buffer.concat(l).includes('GET /via/')).at(-1); sizes.push(Buffer.concat(via).length);
  }
  assert.equal(dialed.length, 2);
  const all = Buffer.concat(lines.flat()); for (const [who, k] of [['phone', phone.pub], ['computer', home.pub]]) assert.ok(!all.includes(k) && !all.includes(Buffer.from(k, 'hex')), `the relay saw the ${who}'s key`);
  assert.equal(sizes[0], sizes[1], 'a longer name made a longer line');
});

test('our relay: an address is forgotten when its window ends, also when nobody else comes', { skip }, async () => {
  const echo = net.createServer((c) => c.on('data', (d) => c.write(d))); await new Promise((r) => echo.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => echo.close(r)));
  const R = await serve({ dial: () => net.connect(echo.address().port, '127.0.0.1'), limits: { windowMs: 150 } }); closers.push(R.close);
  const ws = new WebSocket(`ws://127.0.0.1:${R.port}/api.cloudflare.com:443`); await new Promise((r) => { ws.onopen = r; }); ws.close();
  assert.equal(R.remembered(), 1); await wait(500); assert.equal(R.remembered(), 0);
});

test('our relay: an address is gone within seconds of its window ending, at a window of minutes', { skip, timeout: 30000 }, async () => {
  const echo = net.createServer((c) => c.on('data', (d) => c.write(d))); await new Promise((r) => echo.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => echo.close(r)));
  let now = 1e12; const R = await serve({ dial: () => net.connect(echo.address().port, '127.0.0.1'), clock: () => now, limits: { windowMs: 10 * 60_000 } }); closers.push(R.close);
  const ws = new WebSocket(`ws://127.0.0.1:${R.port}/api.cloudflare.com:443`); await new Promise((r) => { ws.onopen = r; }); ws.close();
  assert.equal(R.remembered(), 1); now += 10 * 60_000; await wait(6000); assert.equal(R.remembered(), 0, 'kept past its window for more than a few seconds');
});

test('our relay asks the name server it is told to, and will not start for sites without one', { skip, timeout: 30000 }, async () => {
  const asked = [], dns = dgram.createSocket('udp4');
  dns.on('message', (m, from) => { let i = 12; const parts = []; while (m[i]) { parts.push(m.subarray(i + 1, i + 1 + m[i]).toString()); i += m[i] + 1; } asked.push(parts.join('.')); const q = m.subarray(12, i + 5);
    dns.send(Buffer.concat([m.subarray(0, 2), Buffer.from([0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0]), q, Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 93, 184, 215, 14])]), from.port, from.address); });
  await new Promise((r) => dns.bind(0, '127.0.0.1', r)); closers.push(() => dns.close());
  const echo = net.createServer((c) => c.on('data', (d) => c.write(d))); await new Promise((r) => echo.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => echo.close(r)));
  const dialed = [], R = await serve({ sites: true, resolver: [`127.0.0.1:${dns.address().port}`], dial: (w, ip) => { dialed.push([w, ip]); return net.connect(echo.address().port, '127.0.0.1'); } }); closers.push(R.close);
  const ws = new WebSocket(`ws://127.0.0.1:${R.port}/quiet-site.example:443`); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; }); ws.close();
  assert.deepEqual(asked, ['quiet-site.example']); assert.deepEqual(dialed, [['quiet-site.example:443', '93.184.215.14']]);
  const run = (...a) => new Promise((resolve) => { const p = spawn(process.execPath, [fileURLToPath(new URL('../pipe/server.mjs', import.meta.url)), '--try', ...a]); let said = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { said += d; }); p.on('close', (code) => resolve({ code, said })); });
  const none = await run('--sites'); assert.equal(none.code, 2); assert.match(none.said, /--resolver/);
  const named = await run('--sites', '--resolver', '127.0.0.1:5335'); assert.equal(named.code, 0, named.said);
});

test('what we ship keeps no addresses where it can help it; the Matrix change is marked for deployment', () => {
  const read = (p) => fs.readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
  assert.match(read('../deploy/matrix/Caddyfile'), /log default \{[^}]*exclude http\.log\.error/);
  const synapse = read('../deploy/matrix/90-foldbase.yaml'); assert.match(synapse, /user_ips_max_age: 10m .*NEEDS DEPLOYMENT/); assert.doesNotMatch(synapse, /user_ips_max_age: 1d/);
  assert.match(read('../deploy/pipe/pipe.service'), /--resolver 127\.0\.0\.1:5335 /); const names = read('../deploy/pipe/unbound-relay.conf'); assert.match(names, /interface: 127\.0\.0\.1/); assert.match(names, /log-queries: no/);
  assert.match(read('../deploy/pipe/install.sh'), /unbound-relay\.conf/); 
  for (const f of ['../deploy/pipe/pipe.service', '../deploy/pipe/unbound-quiet.conf', '../deploy/pipe/second-relay.sh']) { const t = read(f); assert.match(t, /MemorySwapMax=0/, f); assert.match(t, /LimitCORE=0/, f); }
  for (const f of ['../deploy/pipe/unbound-relay.conf', '../deploy/pipe/second-relay.sh']) assert.match(read(f), /infra-host-ttl: 300/, f);
  assert.match(read('../../site/about.html'), /writes nothing to disk/); assert.match(read('../deploy/pipe/README.md'), /names of the sites/); assert.match(read('../deploy/pipe/SECOND-RELAY.md'), /names of the sites/);
});

test('the last words of a site that hangs up at once still reach the phone', { skip, timeout: 30000 }, async () => {
  const { relay } = await scene(), words = 'x'.repeat(200000);
  const end = homeEnd({ relay, acct, me: home.pub, sign: home.sign, own: () => own, dial: async (w, { data, end: hang }) => ({ send() { for (let i = 0; i < words.length; i += 10000) data(enc(words.slice(i, i + 10000))); hang(); }, close() {} }), WS: WebSocket, waiting: 1, againMs: 100 }); closers.push(() => end.stop()); await wait(400);
  let got = 0; await new Promise((resolve) => { const h = new (phoneOf(relay, phone))('wss://home.invalid/site.example:443'); h.onopen = () => h.send(enc('go')); h.onmessage = (e) => { got += e.data.byteLength; }; h.onclose = resolve; h.onerror = resolve; });
  assert.equal(got, words.length);
});
