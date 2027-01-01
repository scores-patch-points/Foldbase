// shell.mjs: the list of the app's own files, written into sw.js, so that opening it once is enough to open it with no network.
//   node tools/shell.mjs          rewrite the list       node tools/shell.mjs --check    exit 1 if it is out of date
// It follows every quoted relative path from the pages to a file that exists. CORE is taken when the worker is installed. LATER is large (the
// document, sheet, PDF and picture editors) and is taken after the app has started, so that the first start does not wait for it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app');
const ROOTS = ['index.html', 'versions.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const LATER = /^few-bytes-en1\.json$|^vendor\/(editors\/(docs|sheets|view|edit|edit-docx|edit-pdf|pdf-text|pdf\.worker|pdf-viewer|calendar|crypto)\.(js|css)|fonts\/[a-z0-9-]+\.woff2|falsify\.js|matrix\/(matrix\.js|pkg\/matrix_sdk_crypto_wasm_bg\.wasm))$/;
// libcurl.asm.mjs is 7 MB that only a web view with no WebAssembly asks for, and only to reach a site: it is not taken ahead of time
const NEVER = /^(test|e2e|setup\/wizard|vendor\/opencode\/bin|vendor\/tts\/(models|node_modules)|vendor\/editors\/(code|vs-)|config\.js$|sw\.js$|vendor\/pipe\/libcurl\.asm\.mjs$)/;
// named at run time, so no scan finds them
const BY_NAME = fs.readdirSync(path.join(APP, 'vendor/editors')).map((n) => `vendor/editors/${n}`).filter((p) => LATER.test(p));

export function shell() {
  const seen = new Set(), queue = [...ROOTS, ...BY_NAME];
  while (queue.length) {
    const p = queue.pop(); if (seen.has(p) || NEVER.test(p)) continue;
    let st; try { st = fs.statSync(path.join(APP, p)); } catch { continue; }
    if (!st.isFile()) continue;
    seen.add(p);
    if (!/\.(html|m?js|css|webmanifest)$/.test(p) || (p.startsWith('vendor/') && st.size > 400_000)) continue;
    const text = fs.readFileSync(path.join(APP, p), 'utf8');
    for (const m of text.matchAll(/(?:["'`]|url\()((?:\.{1,2}\/)?(?!\/)[A-Za-z0-9_@.\/-]+\.(?:m?js|css|json|html|svg|png|woff2?|wasm|webmanifest))(?:["'`)?#])/g)) {
      // as written beside the file that names it, and as a page at the app's root would read it
      for (const at of [path.posix.join(path.posix.dirname(p), m[1]), path.posix.normalize(m[1].replace(/^\.\//, ''))]) if (!at.startsWith('..')) queue.push(at);
    }
  }
  const all = [...seen].sort();
  return { core: all.filter((p) => !LATER.test(p)), later: all.filter((p) => LATER.test(p)) };
}

export function written(src, lists = shell()) {
  const list = (a) => `[${a.map((p) => `'./${p}'`).join(', ')}]`;
  return src.replace(/(\/\/ shell:begin[^\n]*\n)[\s\S]*?(\/\/ shell:end)/, (_, a, b) => `${a}const SHELL = ['./', ${list(lists.core).slice(1)};\nconst LATER = ${list(lists.later)};\n${b}`);
}

/** the modules the page's own scripts import, and what those import: named at the top of the page, so that all are asked for at once and not one ring after another.
 *  Only what is imported outright: a module asked for later, with import(), is not needed to start. */
export function modules() {
  const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8'), seen = new Set(), queue = [];
  const from = (text, dir) => { for (const m of text.matchAll(/(?:^|[;\s}])(?:import|export)\s*(?:[\w$*{][^'"`;()]*?from\s*)?['"](\.{1,2}\/[^'"]+\.m?js)['"]/g)) queue.push(path.posix.normalize(path.posix.join(dir, m[1]))); };   // regex-ok: import statements of this repo's own files
  for (const m of read('index.html').matchAll(/<script type="module">([\s\S]*?)<\/script>/g)) from(m[1], '.');   // regex-ok: this repo's own page
  while (queue.length) { const p = queue.shift(); if (seen.has(p) || !fs.existsSync(path.join(APP, p))) continue; seen.add(p); from(read(p), path.posix.dirname(p)); }
  return [...seen];
}
/** the page's plain scripts and styles, in its own order: without this a browser that holds back its look ahead (it does for a page with its own security rules) fetches them one after another */
const inPage = (page) => [...page.slice(0, page.indexOf('<!-- the files of the page end here')).matchAll(/<script src="(\.\/[^"]+)"|<link rel="stylesheet" href="(\.\/[^"]+)"/g)].filter((m) => m[1] !== './config.js').map((m) => `<link rel="preload" as="${m[1] ? 'script' : 'style'}" href="${m[1] || m[2]}">`).join('');   // regex-ok: this repo's own page
export const named = (page, list = modules()) => page.replace(/(<!-- modules:begin[^\n]*?-->)[\s\S]*?(<!-- modules:end -->)/, (_, a, b) => a + inPage(page) + list.map((p) => `<link rel="modulepreload" href="./${p}">`).join('') + b);   // regex-ok: between this tool's own marks

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const page = path.join(APP, 'index.html'), pageWas = fs.readFileSync(page, 'utf8'), pageNow = named(pageWas); if (pageNow !== pageWas && !process.argv.includes('--check')) fs.writeFileSync(page, pageNow);
  const file = path.join(APP, 'sw.js'), was = fs.readFileSync(file, 'utf8'), now = written(was);
  if (process.argv.includes('--check')) process.exit(was === now && pageWas === pageNow ? 0 : 1);
  fs.writeFileSync(file, now);
  const { core, later } = shell(), kb = (a) => Math.round(a.reduce((n, p) => n + fs.statSync(path.join(APP, p)).size, 0) / 1024);
  console.log(`core ${core.length} files, ${kb(core)} KB; later ${later.length} files, ${kb(later)} KB`);
}
