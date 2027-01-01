// ipfs.mjs: two of the built-in IPFS programs on this computer, on the PUBLIC IPFS network, passing a sealed piece by the space's name and connecting to each other.   node app/e2e/ipfs.mjs <folder to keep them in>
// This is how it is with a program the person runs themselves (local-bridge.mjs). The desktop app's own is not on that network: ipfs-circle.mjs, beside this file.
// Downloads Kubo the first time. Run by hand: it needs the internet and takes minutes.
import path from 'node:path';
import crypto from 'node:crypto';
import { getKubo, startKubo } from '../kubo.mjs';
import { ipfsCarrier, speak } from '../ipfs-carrier.mjs';

const root = process.argv[2]; if (!root) throw new Error('name a folder');
let failed = 0; const ok = (n, p, d = '') => { if (!p) failed++; console.log((p ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(0) + 's';
const nodes = [], carriers = [], log = (t) => console.log('  log:', t);
try {
  const bin = await getKubo(root); ok('the pinned IPFS program is fetched and checked', true, at());
  for (const n of ['a', 'b']) nodes.push(await startKubo(path.join(root, n), bin, { log, open: true }));
  ok('two of them start, each with its own folder and ports', nodes[0].api !== nodes[1].api, at());
  const secret = crypto.randomBytes(32).toString('hex');
  const [a, b] = nodes.map((k) => ipfsCarrier({ secret, api: k.api, word: k.word, lookMs: 5000, log })); carriers.push(a, b);
  ok('its controls refuse a caller without the word', await speak(nodes[0].api)('id').then(() => false, () => true));
  await a.put('w1/one.seg', Buffer.from('from a')); await a.say(); ok('a says what it holds', true, at());
  let got = null; for (let i = 0; i < 40 && !got; i++) { b.look(); await b.list(); got = await b.get('w1/one.seg'); if (!got) await new Promise((r) => setTimeout(r, 3000)); }
  ok('b finds it by the name alone', !!got && got.toString() === 'from a', at());
  const api = async (k, c) => JSON.parse(await speak(k.api, k.word)(c));
  await b.say(); a.look(); await a.list(); b.look(); await b.list();
  const ids = [(await api(nodes[0], 'id')).ID, (await api(nodes[1], 'id')).ID];
  let held = false; for (let i = 0; i < 20 && !held; i++) { held = ((await api(nodes[1], 'swarm/peers')).Peers || []).some((p) => p.Peer === ids[0]); if (!held) await new Promise((r) => setTimeout(r, 3000)); }
  ok('the two hold a connection to each other', held, at());
  await a.put('w1/two.seg', Buffer.from('again')); await a.say(); const t1 = Date.now(); let second = null;
  for (let i = 0; i < 60 && !second; i++) { b.look(); await b.list(); second = await b.get('w1/two.seg'); if (!second) await new Promise((r) => setTimeout(r, 1000)); }
  ok('a second change arrives', !!second, ((Date.now() - t1) / 1000).toFixed(1) + 's');
} catch (e) { failed++; console.log('FAIL ' + e.message); }
finally { carriers.forEach((c) => c.stop?.()); nodes.forEach((n) => n.stop()); console.log(failed ? failed + ' failed' : 'all passed'); setTimeout(() => process.exit(failed ? 1 : 0), 2000); }
