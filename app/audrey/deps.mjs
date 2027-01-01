// The two borrowed parts, loaded by absolute path and never copied or changed:
//   sandbox  tekne modules/audrey/lib/sandbox.mjs  (folder, node, drop)
//   ts       tekne modules/audrey/codecs/ts.mjs    (declarations, mutations, statements, undefinedNames, parses...)
// ts.mjs needs the `typescript` package and tekne has no vendor/ folder on this machine, so AUDREY_TS is
// pointed at the first copy found in TS_PLACES before the import. If none loads, `ts` is null and
// `tsWhy` says why; needTs() then throws that reason. There is no stand-in parser: without ts.mjs the
// tools and the log still work, LOOK and the proposers do not.
// Does NOT: install anything, write anything, or reach the network.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const TEKNE = import.meta.dirname;   // the sandbox and the parser wrapper are copied beside this file (copies.json, at the top of the repo)
export const SANDBOX_PATH = path.join(TEKNE, 'lib', 'sandbox.mjs');
export const TS_PATH = path.join(TEKNE, 'codecs', 'ts.mjs');
const TS_PLACES = [
  process.env.AUDREY_TS,
  path.join(import.meta.dirname, 'vendor', 'typescript'),
  path.join(TEKNE, 'vendor', 'typescript'),
  '/opt/homebrew/lib/node_modules/typescript',
  '/opt/homebrew/lib/node_modules/n8n/node_modules/typescript',
].filter(Boolean);

export const sandbox = await import(SANDBOX_PATH);

export let ts = null;
export let tsWhy = '';
export let tsPackage = null;
for (const place of TS_PLACES) {
  if (!fs.existsSync(path.join(place, 'package.json'))) continue;
  process.env.AUDREY_TS = place;
  try { ts = await import(TS_PATH); tsPackage = place; break; } catch (e) { tsWhy = String(e.message); }
}
if (!ts && !tsWhy) tsWhy = `no typescript package in: ${TS_PLACES.join(', ')}`;

/** ts.mjs, or an error that says why it is not there. */
export function needTs() {
  if (!ts) throw new Error(`TYPED GAP: ${TS_PATH} did not load: ${tsWhy}`);
  return ts;
}

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
/** What was borrowed, with sha256, for the record. */
export function sources() {
  const out = [{ path: SANDBOX_PATH, sha256: sha(SANDBOX_PATH) }, { path: TS_PATH, sha256: sha(TS_PATH) }];
  if (tsPackage) {
    const pkg = JSON.parse(fs.readFileSync(path.join(tsPackage, 'package.json'), 'utf8'));
    out.push({ path: tsPackage, version: pkg.version, sha256: sha(path.join(tsPackage, pkg.main ?? 'lib/typescript.js')) });
  }
  return out;
}
