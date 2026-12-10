// package.mjs — build the downloadable extension package: the extension shell plus the engine it runs on, as one .zip.
// A minimal STORE-method zip writer (no dependencies). The zip is what the web app serves as "/extension.zip".
//   node extension/package.mjs            -> writes extension/dist/eodb-extension.zip
//   import { buildExtension }             -> { file, files }
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', 'app');

const EXTENSION_FILES = ['manifest.json', 'background.js', 'boot.js', 'mount.js', 'content.js', 'popup.html', 'popup.js', 'sidepanel.html', 'sidepanel.js', 'README.md'];
// licences travel with the code they cover. app/filen.mjs is AGPL-3.0, and the engine imports it.
const BESIDE = { 'filen.mjs': ['vendor/filen/LICENSE', 'vendor/filen/NOTICE.md'], 'vendor/dafthunk/anywhere.mjs': ['vendor/dafthunk/LICENSE', 'vendor/dafthunk/README.txt'] };
const IMPORT = /(?:^|[\n;}])\s*(?:import|export)\b[^;'"()=]*?\bfrom\s*['"]([^'"]+)['"]|(?:^|[\n;}])\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/g;   // regex-ok: import paths in source
/** the module names a script asks for */
export const importsOf = (src) => [...src.matchAll(IMPORT)].map((m) => m[1] || m[2] || m[3]);

/** every app file the extension's own scripts reach by import, so a new import in the engine is packaged without anyone listing it */
function reached() {
  const seen = new Set(), todo = EXTENSION_FILES.filter((f) => f.endsWith('.js'));
  while (todo.length) {
    const name = todo.pop(), from = EXTENSION_FILES.includes(name) ? here : appRoot;
    for (const spec of importsOf(fs.readFileSync(path.join(from, name), 'utf8'))) {
      if (!spec.startsWith('.')) throw new Error(`${name} imports "${spec}": a browser can only load a file in the package`);
      const to = path.posix.join(path.posix.dirname(name), spec);
      if (EXTENSION_FILES.includes(to) || seen.has(to)) continue;
      if (to.startsWith('..') || !fs.existsSync(path.join(appRoot, to))) throw new Error(`${name} imports "${spec}", which is not in app/`);
      seen.add(to); todo.push(to);
    }
  }
  return seen;
}
const VENDOR_DIR = path.join(appRoot, 'vendor', 'pharos');
// all of it, however deep: ed25519.mjs imports from vendor/pharos/vendor, and those folders carry their licences
const walk = (dir, at = '') => fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir, `${at}${e.name}/`) : [at + e.name]));

// ---- a minimal ZIP (STORE, no compression) -------------------------------------------------------------------------
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zip(entries) {
  const parts = [], central = []; let offset = 0;
  for (const { name, data } of entries) {
    const nb = Buffer.from(name, 'utf8'), crc = crc32(data), sz = data.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(sz, 18); lh.writeUInt32LE(sz, 22);
    lh.writeUInt16LE(nb.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, nb, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 8); ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(sz, 20); ch.writeUInt32LE(sz, 24);
    ch.writeUInt16LE(nb.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38); ch.writeUInt32LE(offset, 42);
    central.push(ch, nb);
    offset += 30 + nb.length + sz;
  }
  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cdSize, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...parts, ...central, eocd]);
}

/** every file of the package, as { name, data }: the extension's own, and each app file they reach */
function collect() {
  const entries = [];
  for (const f of EXTENSION_FILES) entries.push({ name: f, data: fs.readFileSync(path.join(here, f)) });
  const wanted = reached();
  for (const f of walk(VENDOR_DIR)) wanted.add('vendor/pharos/' + f);   // with it cells.json, which is read rather than imported, and noble's licences
  for (const [file, beside] of Object.entries(BESIDE)) if (wanted.has(file)) for (const f of beside) wanted.add(f);
  for (const f of [...wanted].sort()) entries.push({ name: f, data: fs.readFileSync(path.join(appRoot, f)) });
  return entries;
}

/** a short stamp of what is in the package: its file names and bytes, nothing else (not when it was built, not where from), so the same code always has the same stamp */
export function stampOf(entries = collect()) {
  const h = crypto.createHash('sha256');
  for (const { name, data } of [...entries].sort((a, b) => (a.name < b.name ? -1 : 1))) { h.update(`${name}\0${data.length}\0`); h.update(data); }
  return h.digest('hex').slice(0, 12);
}

/** `origin` is where the app that serves this package is, so an installed copy can ask it whether a newer one exists (boot.js `newerBuild`); a package built by hand has none */
export function buildExtension(outDir, { origin } = {}) {
  const entries = collect(), stamp = stampOf(entries);
  entries.push({ name: 'build.json', data: Buffer.from(JSON.stringify({ stamp, ...(origin ? { origin } : {}) })) });
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, 'eodb-extension.zip');
  fs.writeFileSync(out, zip(entries));
  return { file: out, files: entries.length, stamp };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const r = buildExtension(path.join(here, 'dist'));
  console.log(`wrote ${r.file} (${r.files} files)`);
}
