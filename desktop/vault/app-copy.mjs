// app-copy.mjs: the copy of the Foldbase app that only the system can change. The vault answers this one and no other (service.mjs `app`).
// Made from the Foldbase app the person has and the files of the version being installed, then closed to other programs of the person's:
//   - the ways Electron lets a caller run its own code in the app are switched off in the program itself (its "fuses"): run as Node, NODE_OPTIONS, --inspect;
//   - it is signed here, for this Mac only, with the system's own protection for programs ("hardened runtime"): no debugger of the person's attaches to it and no library is slipped in;
//   - boot.cjs refuses to start with anything asked on the command line, and forgets the settings a caller gave it.
import fs from 'node:fs';
import path from 'node:path';

const PARTS = ['app', 'desktop', 'extension'], LEFT_OUT = new Set(['node_modules', 'test', 'e2e', '.git', '.DS_Store']);
/** the version's own files, with nothing that is only for making it */
export const versionFiles = (source) => PARTS.filter((d) => fs.existsSync(path.join(source, d))).flatMap((d) => { const out = [], go = (p) => { for (const e of fs.readdirSync(path.join(source, p), { withFileTypes: true })) { if (LEFT_OUT.has(e.name)) continue; const q = path.join(p, e.name); if (e.isDirectory()) go(q); else if (e.isFile()) out.push(q); } }; go(d); return out; });   // links are left out

const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', OFF = 0x30, FUSES = { runAsNode: 0, nodeOptions: 2, inspect: 3 };   // electron/docs/tutorial/fuses.md: the mark, a version, how many, then one character each
/** switches those off in the bytes of Electron's own library; throws if they are not where they should be */
export function closeFuses(bytes) {
  const mark = Buffer.from(SENTINEL); let at = bytes.indexOf(mark), n = 0; if (at < 0) throw new Error('This app cannot be closed to other programs.');
  for (; at >= 0; at = bytes.indexOf(mark, at + 1)) { const v = at + mark.length; if (bytes[v] !== 1 || bytes[v + 1] < 4) throw new Error('This app cannot be closed to other programs.'); for (const i of Object.values(FUSES)) bytes[v + 2 + i] = OFF; n++; }
  return n;
}
const MAY = ['com.apple.security.cs.allow-jit', 'com.apple.security.cs.allow-unsigned-executable-memory', 'com.apple.security.cs.disable-library-validation', 'com.apple.security.device.audio-input', 'com.apple.security.device.camera'];   // what Chromium needs. Its libraries carry no maker's name, so that they have the same maker cannot be asked; never get-task-allow, which lets a debugger in
const plist = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>${MAY.map((k) => `<key>${k}</key><true/>`).join('')}</dict></plist>\n`;

/** `to`: where the app will be, in a folder only the caller can change. `run`: roles.mjs. `fill(dir)`: puts the version's files there */
export async function makeApp({ from, to, run, fill }) {
  const must = async (file, args) => { const r = await run(file, args); if (r.code) throw new Error(`${path.basename(file)} did not work on the app.`); };
  await must('/usr/bin/ditto', ['--noextattr', '--noacl', from, to]); const res = path.join(to, 'Contents', 'Resources'), app = path.join(res, 'app');
  for (const n of ['default_app.asar', 'app.asar', 'app']) fs.rmSync(path.join(res, n), { recursive: true, force: true });
  fs.mkdirSync(app, { mode: 0o755 }); fill(app);
  const lib = fs.realpathSync(path.join(to, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Electron Framework')); if (!lib.startsWith(fs.realpathSync(to) + path.sep)) throw new Error('The app uses parts that are not its own.');
  const bytes = fs.readFileSync(lib); closeFuses(bytes); fs.writeFileSync(lib, bytes);
  const may = `${to}.may.plist`; fs.writeFileSync(may, plist);
  try { await must('/usr/bin/codesign', ['--force', '--deep', '--options', 'runtime', '--entitlements', may, '--sign', '-', to]); await must('/usr/bin/codesign', ['--verify', '--deep', '--strict', to]); } finally { fs.rmSync(may, { force: true }); }
}
/** fills it with a version of Foldbase */
export const foldbaseIn = (source) => (app) => {
  for (const f of versionFiles(source)) { const to = path.join(app, f); fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o755 }); fs.copyFileSync(path.join(source, f), to); fs.chmodSync(to, 0o644); }
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'foldbase-desktop', productName: 'Foldbase', version: '0.1.0', main: 'desktop/vault/boot.cjs' }));
};
