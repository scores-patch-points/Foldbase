// Logging in to a person's own computer from another of their devices: who can, who cannot, and what ends it. A real SSH server on this computer stands for the computer's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { usePure, generateKey, signBytes } from '../vendor/pharos/identity-pure.mjs';
import { serve } from '../pipe/server.mjs';
import { homeEnd, homeThrough, homeTag } from '../home-line.mjs';
import { remoteEnd, remoteAsk, askNode, whichDevice, settings, turnOn, turnOff, inNow, history, loginArgs, MOST } from '../remote-end.mjs';
import { sshArgs } from '../remote.mjs';
import { FarTerminal } from '../remote-term.mjs';

usePure();
const enc = (s) => new TextEncoder().encode(s), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const closers = []; test.after(async () => { for (const c of closers.reverse()) await c(); });
const person = (name) => { const k = generateKey(); return { name, pub: k.pub, sign: (t) => signBytes(k.priv, enc(t)) }; };
const folder = () => { const d = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'rm-')); closers.push(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const until = async (f, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await f(); if (v) return v; await wait(40); } return null; };
const have = (p) => fs.existsSync(p);
const sshd = ['/usr/sbin/sshd', '/usr/bin/sshd'].find(have), noSsh = sshd ? false : 'no SSH server program here';

async function scene({ ways = ['ssh'], port, ...more } = {}) {
  const R = await serve({ homes: true, origins: ['https://app.example'] }); closers.push(R.close);
  const echo = net.createServer((c) => { c.write('hello from the login\n'); c.on('data', (d) => c.write(d)); c.on('error', () => {}); }); await new Promise((r) => echo.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { echo.close(r); }));
  const acct = 'a'.repeat(64), desk = person('desk'), laptop = person('laptop'), stranger = person('stranger'), own = [desk.pub, laptop.pub], dir = folder(), mine = folder(), told = [], relay = `ws://127.0.0.1:${R.port}/`;
  const p = port || echo.address().port, clock = { t: null };
  const end = remoteEnd({ dir, relay, acct, me: desk.pub, sign: desk.sign, own: () => own, nameOf: () => 'laptop', ports: { ssh: p, screen: 1, term: p }, tell: (t) => told.push(t), lookMs: 100, againMs: 100, clock: () => clock.t ?? Date.now(), ...more }); closers.push(() => end.stop());
  const devices = () => [desk, laptop].map((d) => ({ pub: d.pub, name: d.name, self: d === laptop, status: own.includes(d.pub) ? 'active' : 'revoked' }));
  const ask = await remoteAsk({ dir: mine, relay, acct, me: laptop.pub, sign: laptop.sign, own: () => own, devices }); closers.push(() => ask.stop());
  if (ways) { turnOn(dir, ways); await wait(500); }
  return { acct, desk, laptop, stranger, own, dir, mine, told, relay, clock };
}
const opens = (S, way = 'ssh') => askNode(S.mine, { device: 'desk', way });
/** the same, once the computer waits again: the relay may take a moment to see that the line before has ended, longer on a busy machine, and until then nobody answers. Any other answer is given as it is */
const opensAgain = async (S, missed = () => {}, ms = 20000) => { for (const t = Date.now(); ;) { try { return await opens(S); } catch (e) { if (!/did not answer/.test(e.message) || Date.now() - t > ms) throw e; missed(); await wait(100); } } };
/** a line made by hand, for one who does not use our program */
const byHand = (S, who, what, o = {}) => new Promise((resolve) => {
  const Hop = homeThrough({ relay: S.relay, acct: S.acct, home: S.desk.pub, me: who.pub, sign: who.sign, own: () => [S.desk.pub, who.pub], use: 'control', ms: 4000, missed: (w, said) => resolve({ why: w, said }), ...o }), h = new Hop(`x/${what}`), got = [];
  h.onopen = () => {}; h.onmessage = (e) => { got.push(Buffer.from(e.data).toString()); resolve({ got: got.join(''), h }); }; h.onerror = () => resolve({ why: 'refused' }); h.onclose = () => resolve({ why: 'closed' });
});

test('a computer nobody turned this on at cannot be reached, whoever asks', { timeout: 60000 }, async () => {
  const S = await scene({ ways: null }); await wait(300);
  assert.deepEqual(settings(S.dir), { on: false, ways: [] }); await assert.rejects(opens(S), /did not answer/); assert.equal(S.told.length, 0);
  for (const junk of ['', '{', '{"on":"yes","ways":["ssh"]}', '{"on":true,"ways":["everything"]}', '{"on":true}']) { fs.writeFileSync(path.join(S.dir, 'remote.json'), junk); assert.equal(settings(S.dir).on, false, junk); }
  assert.throws(() => turnOn(S.dir, ['anything'])); assert.throws(() => turnOn(S.dir, []));
});

test('turned on: another device of the same account reaches its login; both are told and it is written down; off ends it at once', { timeout: 60000 }, async () => {
  const S = await scene(), { socket } = await opens(S); let got = ''; socket.on('data', (d) => { got += d; }); socket.resume();
  assert.ok(await until(() => got.includes('hello from the login')), got); socket.write('typed words'); assert.ok(await until(() => got.includes('typed words')));
  assert.equal(inNow(S.dir)[0]?.name, 'laptop'); assert.match(S.told[0], /laptop connected/);
  let gone = false; socket.on('close', () => { gone = true; }); turnOff(S.dir); assert.ok(await until(() => gone, 3000), 'off ends who is in'); assert.deepEqual(inNow(S.dir), []);
  const h = history(S.dir); assert.equal(h.length, 1); assert.equal(h[0].ended, 'turned off'); assert.ok(!JSON.stringify(h).includes('typed'), 'nothing that was typed is written down'); assert.equal(fs.statSync(path.join(S.dir, 'remote-log.jsonl')).mode & 0o77, 0);
  await wait(300); await assert.rejects(opens(S), /did not answer/);
});

test('another person\u2019s device is refused, even one that knows the account, the computer\u2019s key and the place it waits', { timeout: 60000 }, async () => {
  const S = await scene(), r = await byHand(S, S.stranger, 'ssh'); assert.ok(!r.got, JSON.stringify(r)); assert.equal(S.told.length, 0); assert.deepEqual(inNow(S.dir), []);
  // and our own program does not ask for a computer outside the account
  const other = await new Promise((resolve) => { const Hop = homeThrough({ relay: S.relay, acct: S.acct, home: S.stranger.pub, me: S.laptop.pub, sign: S.laptop.sign, own: () => S.own, use: 'control', ms: 3000, missed: resolve }), h = new Hop('x/ssh'); h.onerror = () => {}; }); assert.equal(other, 'account');
  assert.throws(() => whichDevice([{ pub: S.stranger.pub, name: 'x', status: 'revoked' }], 'x')); assert.throws(() => whichDevice([{ pub: 'a'.repeat(64), name: 'x', status: 'active' }, { pub: 'b'.repeat(64), name: 'x', status: 'active' }], 'x'), /more than one/);
});

test('a device taken out of the account is out, in the middle of a session too', { timeout: 60000 }, async () => {
  const S = await scene(), { socket } = await opens(S); let gone = false; socket.resume(); socket.on('close', () => { gone = true; }); await until(() => inNow(S.dir).length);
  S.own.splice(S.own.indexOf(S.laptop.pub), 1); assert.ok(await until(() => gone, 3000)); assert.equal(history(S.dir)[0].ended, 'device removed');
  const r = await byHand(S, S.laptop, 'ssh'); assert.ok(!r.got, JSON.stringify(r));
});

test('only the ways that were named, and never another port or address', { timeout: 60000 }, async () => {
  const S = await scene();
  assert.match((await byHand(S, S.laptop, 'term someone')).said, /not turned on/); assert.match((await byHand(S, S.laptop, 'screen')).said, /not turned on/);
  for (const what of ['127.0.0.1:22', 'ssh 127.0.0.1:80', 'term -oProxyCommand=x', 'term a b', 'shell', 'ssh\nscreen']) { const r = await byHand(S, S.laptop, what); assert.ok(!r.got && !r.said, `${what}: ${JSON.stringify(r)}`); }
  await wait(300); turnOn(S.dir, ['ssh', 'screen']); await wait(300); await assert.rejects(opens(S, 'screen'), /Screen sharing is off/);
});

test('being the way out for browsing gives no way in, and the other way round', { timeout: 60000 }, async () => {
  const S = await scene({ ways: null }), dialed = [], end = homeEnd({ relay: S.relay, acct: S.acct, me: S.desk.pub, sign: S.desk.sign, own: () => S.own, dial: async (w) => { dialed.push(w); return null; }, againMs: 100 }); closers.push(() => end.stop()); await wait(300);
  assert.notEqual(await homeTag(S.acct, S.desk.pub), await homeTag(S.acct, S.desk.pub, 'control'));
  assert.equal((await byHand(S, S.laptop, 'ssh')).why, 'off'); assert.deepEqual(dialed, []);
  const T = await scene(); assert.ok((await byHand(T, T.laptop, 'site.example:443', { use: 'browsing' })).why); assert.equal(T.told.length, 0);
});

test('tries are few: after that the computer does not even ask', { timeout: 60000 }, async () => {
  const S = await scene(); S.clock.t = Date.now();
  // a try can be counted at the computer and its answer lost on the way, so what is asked is: no more than that many get in, and nobody is refused before that many were made
  let got = 0, lost = 0; const inAgain = () => opensAgain(S, () => { lost++; });
  await assert.rejects(async () => { while (got <= MOST.tries) { const { socket } = await inAgain(); got++; socket.destroy(); await until(() => !inNow(S.dir).length); await wait(120); } }, /Too many tries/);
  assert.ok(got <= MOST.tries && got + lost >= MOST.tries, `${got} got in, ${lost} were not answered`); await assert.rejects(inAgain(), /Too many tries/);
  S.clock.t += MOST.windowMs + 1; await wait(200); const { socket } = await inAgain(); socket.destroy();
});

/** a real SSH server as this user, on a port of its own, that takes one key and no password */
async function server() {
  const d = folder(), key = (n) => { execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', path.join(d, n)]); return path.join(d, n); }, host = key('host'), good = key('good'), bad = key('bad');
  fs.copyFileSync(`${good}.pub`, path.join(d, 'allowed')); fs.chmodSync(path.join(d, 'allowed'), 0o600);
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  fs.writeFileSync(path.join(d, 'conf'), `Port ${port}\nListenAddress 127.0.0.1\nHostKey ${host}\nPidFile ${d}/pid\nAuthorizedKeysFile ${d}/allowed\nStrictModes no\nUsePAM no\nPasswordAuthentication yes\nKbdInteractiveAuthentication no\n`);
  const p = spawn(sshd, ['-D', '-e', '-f', path.join(d, 'conf')], { stdio: 'ignore' }); closers.push(() => p.kill()); await until(() => new Promise((r) => { const s = net.connect(port, '127.0.0.1'); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); }));
  return { port, good, bad, d };
}
const sshRun = (S, key, d, words) => new Promise((r) => {
  const c = spawn('ssh', ['-F', '/dev/null', '-i', key, '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'BatchMode=yes', '-o', `UserKnownHostsFile=${d}/known`, ...sshArgs({ dir: S.mine, device: S.desk.pub, user: os.userInfo().username, more: words })], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = ''; c.stdout.on('data', (x) => { out += x; }); c.stderr.on('data', (x) => { err += x; }); c.on('close', (code) => r({ code, out, err }));
});

test('the ordinary ssh program logs in through the line with the right key, and not with a wrong one', { skip: noSsh, timeout: 90000 }, async () => {
  const H = await server(), S = await scene({ port: H.port });
  const ok = await sshRun(S, H.good, H.d, ['echo', 'inside-$((40+2))']); assert.equal(ok.out.trim(), 'inside-42', JSON.stringify(ok)); assert.equal(ok.code, 0);
  const big = await sshRun(S, H.good, H.d, ['head -c 3000000 /dev/zero | tr "\\0" a']); assert.equal(big.out.length, 3000000, 'more than a browsing line of the relay would hold');
  const no = await sshRun(S, H.bad, H.d, ['echo', 'inside']); assert.equal(no.out, ''); assert.match(no.err, /Permission denied/);
  assert.throws(() => sshArgs({ dir: '/x', device: S.desk.pub, user: '-oProxyCommand=x' }), /not a user name/);
});

test('the terminal in a browser asks for the computer\u2019s own login; a wrong password gets nothing, and no key of the computer\u2019s own is used for it', { skip: noSsh, timeout: 90000 }, async () => {
  const H = await server(), S = await scene({ ways: ['term'], port: H.port }), user = os.userInfo().username; let out = '', over = false;
  const Hop = homeThrough({ relay: S.relay, acct: S.acct, home: S.desk.pub, me: S.laptop.pub, sign: S.laptop.sign, own: () => S.own, use: 'control' }), h = new Hop(`x/term ${user}`);
  let buf = ''; h.onmessage = (e) => { buf += Buffer.from(e.data); for (let i; (i = buf.indexOf('\n')) >= 0;) { const o = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (o.d) out += o.d; if ('exit' in o) over = o.exit; } }; h.onclose = () => { if (over === false) over = 'closed'; };
  for (let i = 1; i <= 3; i++) { assert.ok(await until(() => (out.match(/password:/gi) || []).length >= i), `asked ${i}: ${out}`); h.send(enc(JSON.stringify({ d: 'wrong-password\r' }) + '\n')); }
  assert.ok(await until(() => over !== false), out); assert.notEqual(over, 0); assert.match(out, /denied/i); assert.ok(!out.includes('wrong-password'), 'not shown back');
  const args = loginArgs('me', 22).join(' '); for (const must of ['PubkeyAuthentication=no', '-e none', '-F /dev/null', 'ClearAllForwardings=yes']) assert.ok(args.includes(must), must);
  await until(() => history(S.dir).length); assert.ok(!fs.readFileSync(path.join(S.dir, 'remote-log.jsonl'), 'utf8').includes(user), 'the login name is not written down');
});

test('the page\u2019s terminal shows the far computer\u2019s own login prompt, and says why when it is refused', { skip: noSsh, timeout: 60000 }, async () => {
  const H = await server(), S = await scene({ ways: ['term'], port: H.port }), line = { relay: S.relay, acct: S.acct, home: S.desk.pub, me: S.laptop.pub, sign: S.laptop.sign, own: () => S.own };
  let seen = '', ended = false; const t = new FarTerminal({ line, user: os.userInfo().username, onPaint: (h) => { seen = h; }, onExit: () => { ended = true; } });
  await t.start({ cols: 90, rows: 20 }); assert.ok(await until(() => /password/i.test(seen)), seen); await t.send('nope\r'); assert.ok(await until(() => /denied|try again/i.test(seen)), seen);
  await t.close(); assert.ok(await until(() => !inNow(S.dir).length), 'closing the page ends the session there');
  await assert.rejects(new FarTerminal({ line, user: '-oProxyCommand=x' }).start(), /not a user name/);
  turnOff(S.dir); await wait(400); await assert.rejects(new FarTerminal({ line, user: 'me' }).start(), /did not answer/); assert.equal(ended, false);
});

// ---- a terminal that outlives its line. In place of the computer's login these tests use a plain shell, so that they need no password
const shells = { asks: () => ({ shell: '/bin/sh', args: ['-i'] }) }, seenBy = () => { let t = null, at = ''; const o = { onPaint: () => { at = t.screen.text(); }, get text() { return at; }, set term(x) { t = x; } }; return o; };
const lineOf = (S, who = S.laptop, drops = []) => ({ relay: S.relay, acct: S.acct, home: S.desk.pub, me: who.pub, sign: who.sign, own: () => S.own, WS: class extends WebSocket { constructor(...a) { super(...a); drops.push(this); } } });
test('a line that drops does not end what is running: the same page comes back to it, and sees what it said meanwhile', { timeout: 60000 }, async () => {
  const S = await scene({ ways: ['term'], ...shells }), drops = [], said = [], see = seenBy();
  const t = new FarTerminal({ line: lineOf(S, S.laptop, drops), user: 'me', again: [0.05], onPaint: () => see.onPaint(), onStatus: (s) => said.push(s.state) }); see.term = t; await t.start({ cols: 80, rows: 20 });
  await t.send('echo be$((1+1))fore; (sleep 1.5; echo wh$((2+2))ile) &\r'); assert.ok(await until(() => /be2fore/.test(see.text)), see.text);
  for (const w of drops) w.close(); assert.ok(await until(() => said.includes('lost')), said.join()); assert.ok(await until(() => said.filter((s) => s === 'open').length === 2), said.join());
  assert.ok(await until(() => /be2fore/.test(see.text) && /wh4ile/.test(see.text)), see.text); assert.equal(inNow(S.dir).length, 1, 'one login, not two');
  await t.send('echo st$((3+3))ill\r'); assert.ok(await until(() => /st6ill/.test(see.text)), see.text);
  const next = seenBy(), u = new FarTerminal({ line: lineOf(S), user: 'me', mark: t.mark, onPaint: () => next.onPaint() }); next.term = u; await u.start({ cols: 80, rows: 20 });
  assert.ok(await until(() => /st6ill/.test(next.text)), 'a page that was closed by the phone and opened again'); assert.equal(inNow(S.dir).length, 1);
  await u.close(); assert.ok(await until(() => !inNow(S.dir).length), 'closing it ends it there'); await t.close();
});
test('a login left behind ends: when nobody comes back in time, and at once when this is turned off or the device is removed; another mark never opens it', { timeout: 60000 }, async () => {
  for (const how of ['time', 'off', 'removed']) {
    const S = await scene({ ways: ['term'], ...shells, keepMs: how === 'time' ? 1500 : 60_000 }), drops = [], see = seenBy(), t = new FarTerminal({ line: lineOf(S, S.laptop, drops), user: 'me', again: [999], onPaint: () => see.onPaint() }); see.term = t; await t.start();
    await t.send('echo mi$((4+4))ne\r'); assert.ok(await until(() => /mi8ne/.test(see.text)), see.text); for (const w of drops) w.close(); await wait(300); assert.equal(inNow(S.dir).length, 1, 'it waits');
    if (how === 'time') { const o = seenBy(), u = new FarTerminal({ line: lineOf(S), user: 'me', onPaint: () => o.onPaint() }); o.term = u; await u.start(); await u.send('echo ot$((5+4))her\r'); assert.ok(await until(() => /ot9her/.test(o.text))); assert.ok(!/mi8ne/.test(o.text), 'without its mark it is a new one'); await u.close(); }
    if (how === 'off') turnOff(S.dir); if (how === 'removed') S.own.splice(S.own.indexOf(S.laptop.pub), 1);
    assert.ok(await until(() => !inNow(S.dir).length), how); await t.close();
  }
});
