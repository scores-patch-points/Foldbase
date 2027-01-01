// public-ipfs.mjs: a small website on the PUBLIC IPFS network from the built-in program, read back through a public gateway as a visitor would.   node app/e2e/public-ipfs.mjs <folder to keep it in>
// By hand: it needs the internet and takes minutes.
import path from 'node:path'; import crypto from 'node:crypto';
import { getKubo, startKubo } from '../kubo.mjs'; import { publicIpfs } from '../public-ipfs.mjs'; import { homeOf } from '../site-hosts.mjs';
const root = process.argv[2]; if (!root) throw new Error('name a folder'); let failed = 0, k; const t0 = Date.now(), ok = (n, p, d = '') => { if (!p) failed++; console.log(`${p ? 'PASS' : 'FAIL'} ${n} — ${((Date.now() - t0) / 1000).toFixed(0)}s ${d}`); };
try {
  k = await startKubo(path.join(root, 'public'), await getKubo(root), { open: true, log: console.log }); const p = publicIpfs({ ...k, log: console.log }), secret = crypto.randomBytes(32).toString('hex'), word = crypto.randomBytes(8).toString('hex');
  const r = await p.put(secret, [{ path: 'index.html', text: `<!doctype html><title>Test page</title><p>${word}` }, { path: 'signed-site.json', text: '{}' }]); ok('published', !!r.cid, r.cid);
  const url = homeOf('ipfs', r); let got = null, last = ''; for (const end = Date.now() + 6 * 60_000; Date.now() < end && !got;) { try { const x = await fetch(url, { signal: AbortSignal.timeout(60_000) }), t = await x.text(); last = `${x.status} cors ${x.headers.get('access-control-allow-origin')}`; if (t.includes(word)) got = x; } catch (e) { last = e.name; } if (!got) await new Promise((d) => setTimeout(d, 5000)); }
  ok('a public gateway shows it by its name', !!got, `${url} ${last}`); await p.end(secret); ok('taken back', true);
} catch (e) { failed++; console.log('FAIL', e.message); } finally { k?.stop(); setTimeout(() => process.exit(failed ? 1 : 0), 1500); }
