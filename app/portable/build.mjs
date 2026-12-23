// build.mjs: make the one-file app from this folder, the same bytes every time from the same sources.
//   node app/portable/build.mjs <out.html>        prints its sha-256: the version a signer signs (RELEASING.md) and a .phr records
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collect, appText, assemble } from './bundle.mjs';

export const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = async (p) => { try { return fs.readFileSync(path.join(APP, p), 'utf8'); } catch (e) { if (e.code === 'ENOENT' || e.code === 'EISDIR') return null; throw e; } };

export async function build() {
  const parts = await collect(read);
  if (parts.missing.length) throw new Error(`missing: ${parts.missing.join(', ')}`);
  const html = assemble({ app: appText(parts) });
  return { html, parts, version: crypto.createHash('sha256').update(html).digest('hex') };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [out] = process.argv.slice(2);
  if (!out) { console.error('usage: node app/portable/build.mjs <out.html>'); process.exit(2); }
  const r = await build();
  fs.writeFileSync(out, r.html);
  console.log(`${out}: ${(r.html.length / 1048576).toFixed(1)} MB, ${Object.keys(r.parts.modules).length} modules, version ${r.version}`);
}
