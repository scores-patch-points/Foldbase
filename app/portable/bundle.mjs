// bundle.mjs: the whole app as ONE HTML file that opens from file:// with no server, carrying a person's space sealed under a recovery key.
// It is the app's own files, not a second app: index.html's markup, its scripts and the modules they reach, held as text in the file and started by a
// small loader through an import map of data: addresses. Nothing is fetched to run it. The same sources and the same data give the same bytes, so
// Node (portable/build.mjs) and the page (Settings, "Save a copy I can always open") make the same file and anyone can compare them.
//
// What a file cannot do, whatever is in it: a service worker, passkeys, Google or Microsoft sign-in (they need a web address).

/** read by name at run time, so no scan of the source finds them */
const MODULES = ['vendor/editors/docs.js', 'vendor/editors/sheets.js', 'portable/open.mjs'];
const ASSETS = ['vendor/pharos/cells.json', 'vendor/node-names.json', 'persona/rules.json'];
const STYLES_BY_NAME = ['vendor/editors/docs.css', 'vendor/editors/sheets.css'];
const PICTURES = ['brand/mark-light.svg', 'brand/mark-dark.svg'];

const SPEC = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"\n$]+)\2/g;   // regex-ok: module specifiers
const join = (base, rel) => { const out = base.split('/').slice(0, -1); for (const p of rel.split('/')) { if (p === '..') out.pop(); else if (p !== '.' && p !== '') out.push(p); } return out.join('/'); };
const forScript = (text) => text.split('</script').join('<\\/script').split('<!--').join('<\\!--');

/** `read(path)` -> the file's text, or null when the app has none by that name */
export async function collect(read) {
  const index = await read('index.html'); if (index === null) throw new Error('index.html could not be read');
  const modules = new Map(), styles = [], classic = [], inline = [], assets = {}, missing = [];
  const need = async (path) => { const t = await read(path); if (t === null) missing.push(path); return t; };

  /** point every import of a file that exists at its name in the import map, and take that file in */
  async function rewrite(text, from) {
    const found = [...text.matchAll(SPEC)];
    for (const m of found) {
      const path = join(from, m[3]);
      if (modules.has(path)) continue;
      const source = await read(path); if (source === null) continue;
      modules.set(path, '');   // held before the recursion: modules import each other in rings
      modules.set(path, await rewrite(source, path));
    }
    const named = text.replace(SPEC, (all, lead, q, rel) => { const path = join(from, rel); return modules.has(path) ? `${lead}${q}app:/${path}${q}` : all; });
    // a module held in the file has no address of its own to resolve a neighbour against: it is given the one it would have beside the file.
    // Only the `new URL(x, import.meta.url)` form is changed: the words also appear inside strings, which are left as they are.
    const placed = named.replace(/(new URL\([^()]{0,60}?,\s*)import\.meta\.url\)/g, `$1new URL('./${from}', document.baseURI))`);   // regex-ok: module source
    return placed.split("import('./vendor/editors/'").join("import('app:/vendor/editors/'");
  }

  // the markup, without its scripts, styles and install links: those are carried beside it
  let markup = '';
  const TAG = /<script\b([^>]*)>([\s\S]*?)<\/script>|<link\b[^>]*>/g;   // regex-ok: our own index.html
  let at = 0;
  for (const m of index.matchAll(TAG)) {
    markup += index.slice(at, m.index); at = m.index + m[0].length;
    if (m[0].startsWith('<link')) {
      const href = /href="\.\/([^"]+)"/.exec(m[0]);   // regex-ok: attribute
      if (href && m[0].includes('rel="stylesheet"')) { const css = await need(href[1]); if (css !== null) styles.push(css); }
      continue;
    }
    const attrs = m[1], src = /src="\.\/([^"]+)"/.exec(attrs), isModule = attrs.includes('type="module"');   // regex-ok: attribute
    if (src) { if (src[1] === 'config.js') continue; const t = await need(src[1]); if (t !== null) classic.push(await rewrite(t, src[1])); continue; }
    if (m[2].includes('serviceWorker.register(')) continue;
    if (isModule) inline.push(await rewrite(m[2], 'index.html')); else classic.push(await rewrite(m[2], 'index.html'));
  }
  markup += index.slice(at);
  for (const path of MODULES) if (!modules.has(path)) { const t = await need(path); if (t !== null) { modules.set(path, ''); modules.set(path, await rewrite(t, path)); } }
  for (const path of STYLES_BY_NAME) { const t = await need(path); if (t !== null) styles.push(t); }
  for (const path of ASSETS) { const t = await need(path); if (t !== null) assets[path] = t; }
  const pictures = {};
  for (const path of PICTURES) { const t = await need(path); if (t !== null) pictures[`./${path}`] = `data:image/svg+xml,${encodeURIComponent(t)}`; }
  const swap = (s) => Object.entries(pictures).reduce((x, [from, to]) => x.split(from).join(to), s);
  return { markup, styles, classic: classic.map(swap), inline: inline.map(swap), modules: Object.fromEntries([...modules].sort(([a], [b]) => (a < b ? -1 : 1))), assets, missing };
}

// The loader. It is the only code that runs by itself; it starts the app out of the text the file holds.
export const LOADER = `(async()=>{
const el=(id)=>document.getElementById(id),P=JSON.parse(el('eodb-app').textContent);
window.EODB_PORTABLE={parts:{app:el('eodb-app').textContent,loader:el('eodb-loader').textContent}};
const real=window.fetch.bind(window);
window.fetch=(a,o)=>{const u=typeof a==='string'?a:'';const k=u.startsWith('./')?u.slice(2):u;return Object.hasOwn(P.assets,k)?Promise.resolve(new Response(P.assets[k],{headers:{'content-type':'application/json'}})):real(a,o);};
const bytes=new TextEncoder(),b64=(s)=>{const u=bytes.encode(s);let t='';for(let i=0;i<u.length;i+=32766)t+=btoa(String.fromCharCode.apply(null,u.subarray(i,i+32766)));return t;};
const imports={};const add=(n,s)=>{imports['app:/'+n]='data:text/javascript;base64,'+b64(s);};
for(const [n,s] of Object.entries(P.modules))add(n,s);
P.inline.forEach((s,i)=>add('__inline'+i,s));
const run=(text,type)=>{const s=document.createElement('script');if(type)s.type=type;s.textContent=text;document.head.appendChild(s);};
run(JSON.stringify({imports}),'importmap');
const page=new DOMParser().parseFromString(P.markup,'text/html');
for(const m of page.head.querySelectorAll('meta[name="viewport"],meta[name="theme-color"]'))document.head.appendChild(document.importNode(m,true));
for(const css of P.styles){const s=document.createElement('style');s.textContent=css;document.head.appendChild(s);}
for(const a of page.body.attributes)document.body.setAttribute(a.name,a.value);
for(const n of [...page.body.childNodes])document.body.appendChild(document.importNode(n,true));
for(const s of P.classic)run(s);
for(let i=0;i<P.inline.length;i++)try{await import('app:/__inline'+i);}catch(e){console.error('portable module '+i,e);window.EODB_PORTABLE.failed=String(e&&e.message||e);}
})();`;

// Scripts in the file are inline, and the app's buttons are inline handlers, so the policy cannot name scripts one by one. What it does stop: loading
// code from any web address, plugins, form posts. What it lets through: the sealed traffic to relays, over TLS or to this computer.
export const CSP = "default-src 'none'; script-src 'unsafe-inline' data: blob: 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; "
  + "connect-src https: wss: http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:* data: blob:; worker-src blob: data:; frame-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'";

/** the app's parts, as the text the file holds. `<` is written as \\u003c, so nothing in it can end the element it sits in */
export const appText = (parts) => JSON.stringify({ markup: parts.markup, styles: parts.styles, classic: parts.classic, inline: parts.inline, modules: parts.modules, assets: parts.assets }).split('<').join('\\u003c');

/** the app file. It holds no data and no date, so its sha-256 is the name of the version, and a signature over it is a signature over all that runs */
export function assemble({ app, loader = LOADER }) {
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="referrer" content="no-referrer"><title>Foldbase</title></head><body>`
    + `<script type="application/json" id="eodb-app">${app}</script><script id="eodb-loader">${forScript(loader)}</script></body></html>\n`;
}
