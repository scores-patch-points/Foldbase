// The work a put costs is done off the page where the browser can (relay-work.mjs), and on the page where it cannot. node app/e2e/work-workers.mjs
import http from 'node:http';
import { readFile, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, connect } from './chrome.mjs';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const srv = http.createServer(async (q, r) => { const u = path.normalize(q.url.split('?')[0]); r.setHeader('content-type', u === '/' ? 'text/html' : 'text/javascript'); r.end(u === '/' ? '<p>' : await readFile(path.join(app, u)).catch(() => '')); }).listen(0);
const br = await launch(await mkdtemp(path.join(os.tmpdir(), 'e2e-work-'))); const { send } = await connect(br.version.webSocketDebuggerUrl);
let failed = 0; const say = (ok, what) => { console.log(ok ? 'PASS' : 'FAIL', what); if (!ok) failed++; };
// eight puts at once, each answer checked with the relay's own rule
const eight = `const W = await import('/relay-work.mjs'), now = Date.now(), hour = W.hourOf(now);
  const hs = await Promise.all([...Array(8)].map((_, i) => W.solve({ box: 'b', name: 'blob/' + i, size: 500000, hour, bits: 14 })));
  const ok = hs.every((h, i) => W.paysFor(h, { box: 'b', name: 'blob/' + i, size: 500000, bits: 14, now: Date.now() }));`;
try {
  for (const [what, before, want] of [
    ['on workers', `const Real = Worker; let made = 0; globalThis.Worker = class extends Real { constructor(...a) { super(...a); made++; } };`, 'made > 0'],
    ['on the page when a worker cannot run', `let made = 0; globalThis.Worker = class { constructor() { made++; this.onerror = null; } postMessage() { setTimeout(() => this.onerror({}), 0); } terminate() {} };`, 'made > 0'],
    ['on the page when there are none', `let made = 0; globalThis.Worker = undefined;`, 'made === 0'],
  ]) {
    const { targetId } = await send('Target.createTarget', { url: `http://127.0.0.1:${srv.address().port}/` }); const tab = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await new Promise((r) => setTimeout(r, 1000));
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${before} ${eight} return ok && ${want}; })()`, awaitPromise: true, returnByValue: true }, tab);
    say(r.result?.value === true, `eight puts paid ${what}`);
  }
} finally { br.process.kill(); srv.close(); }
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
