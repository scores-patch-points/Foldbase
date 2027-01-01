// ipfs-circle.mjs: the desktop app's own IPFS, three of them on this computer, over real programs (desktop/reach.cjs): two that chose each other pass sealed pieces; a third that holds the same secret and knows the address is turned away.
//   IPFS_BIN=<kubo-vX/ipfs> node app/e2e/ipfs-circle.mjs       takes about a minute; nothing leaves this computer
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { execFileSync } from 'node:child_process'; import { createRequire } from 'node:module';
import { mailboxCarrier, parseMailboxRoute } from '../net.mjs';
import { getKubo } from '../kubo.mjs';
const BIN = process.env.IPFS_BIN; if (!BIN) { console.log('skipped: no IPFS_BIN'); process.exit(0); }
const { createReachHost } = createRequire(import.meta.url)('../../desktop/reach.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-')), hosts = {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let failed = 0;
const ok = (n, p, d = '') => { if (!p) failed++; console.log((p ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(Buffer.from(s).map((b) => b ^ 90)), decryptString: (b) => Buffer.from(b.map((x) => x ^ 90)).toString() };
const make = (n) => { const dir = path.join(root, n); fs.mkdirSync(path.join(dir, 'ipfs'), { recursive: true }); const at = path.join(dir, 'ipfs', path.basename(path.dirname(BIN))); if (!fs.existsSync(at)) fs.symlinkSync(path.dirname(BIN), at); return (hosts[n] = createReachHost({ dir, safeStorage, dialog: {}, origin: () => 'http://127.0.0.1:1' })); };
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(700)) { const v = await f().catch(() => null); if (v) return v; } return null; };
try {
  const secret = crypto.randomBytes(32).toString('hex'), d = (c) => c.repeat(64), names = ['a', 'b', 'x'];
  await getKubo(path.join((make('a'), root), 'a', 'ipfs')); make('b'); make('x');
  const R = {}; for (const n of names) { const r = await hosts[n].add(null, 'ipfs', secret); if (r.error) throw new Error(r.error); R[n] = r.route; }
  const C = Object.fromEntries(names.map((n) => [n, (({ base, token }) => mailboxCarrier(base, token))(parseMailboxRoute(R[n]))]));
  const me = {}; for (const n of names) { const r = await hosts[n].people(secret, null); if (r.error) throw new Error(r.error); me[n] = { dev: d(n === 'x' ? 'c' : n), peer: r.peer, at: r.at.map((t) => t.split('/p2p/')[0]).filter((t) => !t.startsWith('/ip4/127.') && !t.startsWith('/ip6/::1/')) }; }
  ok('each says where it is', me.a.at.length > 0, `${me.a.at.length} addresses`);
  const kept = (await hosts.a.people(secret, [me.b])); ok('a is told of b, and answers from the same place as before', kept.peer === me.a.peer && kept.people.length === 1); await hosts.b.people(secret, [me.a]); await hosts.x.people(secret, [me.a, me.b]);
  await C.a.putNew('w1/one.seg', Buffer.from('from a')); let t = Date.now();
  const names_ = async (n) => { const l = await C[n].list(); return [...(l instanceof Map ? l.keys() : l)].map((e) => (e && e.name) || e); }, has = (n, f) => until(async () => (await names_(n)).includes(f), 60_000);
  ok('b has what a shares, by itself', await has('b', 'w1/one.seg'), `${Date.now() - t} ms`);
  await C.b.putNew('w1/two.seg', Buffer.from('from b')); t = Date.now(); ok('and a what b shares', await has('a', 'w1/two.seg'), `${Date.now() - t} ms`);
  ok('one who was not chosen has nothing, with the secret and the address both', (await names_('x')).length === 0);
  const peersOf = (n) => { const s = path.join(root, n, 'ipfs', 's'), pid = fs.readFileSync(path.join(s, fs.readdirSync(s)[0], 'pid'), 'utf8'); return execFileSync('lsof', ['-nP', '-a', '-p', pid, '-i', 'TCP', '-sTCP:ESTABLISHED']).toString(); };
  let out = ''; try { out = peersOf('a'); } catch { /* none */ } const far = [...out.matchAll(/->\[?([0-9a-f.:]+)\]?:\d+/g)].map((m) => m[1]), own = new Set(Object.values(os.networkInterfaces()).flat().map((i) => i.address)); ok('the program is connected to nothing outside this computer', far.every((h) => own.has(h)), far.filter((h) => !own.has(h)).join());   // regex-ok: lsof's own lines
  // a stops and is started again: it remembers b
  hosts.a.end(); await sleep(4000); make('a'); await hosts.a.restore(); await C.b.putNew('w1/three.seg', Buffer.from('later')); t = Date.now(); ok('after a restart the two find each other again with no page open', await has('a', 'w1/three.seg'), `${Date.now() - t} ms`);
  // b takes a out
  await hosts.b.people(secret, []); await C.b.putNew('w1/four.seg', Buffer.from('not for a')); await sleep(25_000); const la = await names_('a'); ok('one who was taken out gets nothing new', la.includes('w1/three.seg') && !la.includes('w1/four.seg'), la.join());
} catch (e) { failed++; console.log('FAIL ' + (e.stack || e)); }
finally { for (const h of Object.values(hosts)) h.end(); await sleep(5000); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
