// reach-live.mjs: the real tunnels, tried by hand (app/reach.mjs). It opens a public address to an EMPTY relay, in its sandbox, for a few seconds, checks it from outside, and closes it.
//   node tools/reach-live.mjs [localhost.run|Cloudflare] [--dir folder]
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createReach, TUNNELS, MORE_TUNNELS } from '../app/reach.mjs';
import { PASS_HEADER, boxOf } from '../app/keys/def-ground/box.mjs';
const at = process.argv.indexOf('--dir'), dir = at > 0 ? process.argv[at + 1] : fs.mkdtempSync(path.join(os.tmpdir(), 'reach-live-')), want = process.argv[2];
for (const t of TUNNELS.filter((x) => !want || want.startsWith('--') || x.name === want)) {
  const began = Date.now(), r = createReach({ dir, tunnels: [t] }); let out = `${t.name}: `;
  await r.start(); while (!r.status().url && Date.now() - began < 100_000 && !(r.status().error)) await new Promise((x) => setTimeout(x, 200));
  const { url, error } = r.status();
  if (!url) out += `no address (${error})`; else {
    const secs = ((Date.now() - began) / 1000).toFixed(1), pass = 'a1'.repeat(32), put = () => fetch(`${url}/o/x`, { method: 'PUT', headers: { [PASS_HEADER]: pass, origin: 'https://foldbase.org' }, body: 'sealed', signal: AbortSignal.timeout(15_000) });
    const no = await put(); r.allow([await boxOf(pass)]); const yes = await put(), back = await fetch(`${url}/o/x`, { headers: { [PASS_HEADER]: pass } }), pull = await fetch(`${url}/pull?u=https://example.com`);
    out += `an address in ${secs} s; a stranger's put ${no.status}, our own ${yes.status}, read back ${JSON.stringify(await back.text())}, cors ${yes.headers.get('access-control-allow-origin')}, /pull ${pull.status}`;
  }
  await r.stop(); console.log(out);
}
process.exit(0);
