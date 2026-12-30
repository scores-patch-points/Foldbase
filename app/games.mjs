// games.mjs: games that are fetched when somebody wants to play, kept on this computer, and run in a frame that can reach nothing: not the internet, not Foldbase, not what is saved here.
// Each file is pinned by its hash: what is not exactly that file is never kept or run. The first fetch asks GitHub, which sees this computer's address; after that nothing is asked of anyone.
// Not part of the app's own files and not redistributed by it. No page of the game's own is used, only its program: IPFS-FPS's page also loads Google Analytics and a wallet script, and neither comes along.

const FPS = 'https://raw.githubusercontent.com/underscoredLabs/webgl-ipfs-fps/bd7d34b54e23d6afff01d4a017fc7b472a56ff3c/Build/';
export const GAMES = [{
  id: 'ipfs-fps', name: 'IPFS-FPS', what: 'First person shooter', by: '_dLabs, 2020', licence: 'MIT', from: 'https://github.com/underscoredLabs/webgl-ipfs-fps',
  start: '06-IPFS-FPS-UD.json', loader: 'UnityLoader.js',
  files: [
    { name: 'UnityLoader.js', size: 159307, sha256: 'c8b4189b181b9d0a4437f99e1522bd3d4e5bb9b567d60a51591feff3866a5f94' },
    { name: '06-IPFS-FPS-UD.json', size: 535, sha256: '14afc3263609dcb5a82e9646541fe9b5c6848c123e35daf657066a4735c95cb6' },
    { name: '06-IPFS-FPS-UD.wasm.framework.unityweb', size: 90740, sha256: '669ccd0748af7c4b13b66c965df26e2f19d8804f4afec0d8d92065514ff28db4' },
    { name: '06-IPFS-FPS-UD.wasm.code.unityweb', size: 7630533, sha256: '1d2165fa1fb515e0079cb787e2f34412bba682ce72bddb65b8cf2ef2b5eb01ac' },
    { name: '06-IPFS-FPS-UD.data.unityweb', size: 22953208, sha256: '1ffa98cdac1f35194935e2fa9107d6017e705d5ea6018244df45219c58fc34e1' },
  ].map((f) => ({ ...f, at: FPS + f.name })),
}];
export const sizeOf = (g) => g.files.reduce((n, f) => n + f.size, 0);
const STORE = 'foldbase-games', keyOf = (f) => `/__game/${f.sha256}`;
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const right = async (f, b) => b.byteLength === f.size && hex(await crypto.subtle.digest('SHA-256', b)) === f.sha256;

/** is all of it here */
export async function kept(g, { store = globalThis.caches } = {}) {
  const c = await store.open(STORE); return (await Promise.all(g.files.map((f) => c.match(keyOf(f))))).every(Boolean);
}
export async function remove(g, { store = globalThis.caches } = {}) { const c = await store.open(STORE); await Promise.all(g.files.map((f) => c.delete(keyOf(f)))); }

async function bring(f, { fetcher, signal, on }) {
  const r = await fetcher(f.at, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }); if (!r.ok || !r.body) throw new Error(`The game could not be fetched (${r.status}).`);
  const out = new Uint8Array(f.size), rd = r.body.getReader(); let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; if (n + value.length > f.size) { await rd.cancel().catch(() => {}); throw new Error('What arrived is not the game: it was not kept.'); } out.set(value, n); n += value.length; on(value.length); }
  if (n !== f.size || !await right(f, out)) throw new Error('What arrived is not the game: it was not kept.');
  return out;
}
/** every file of a game, from this computer, or fetched and then kept. -> { name: ArrayBuffer }. `progress(part)`: 0 to 1 */
export async function load(g, { store = globalThis.caches, fetcher = (...a) => globalThis.fetch(...a), signal, progress = () => {} } = {}) {
  const c = await store.open(STORE), out = {}, all = sizeOf(g); let n = 0; const on = (k) => { n += k; progress(Math.min(1, n / all)); };
  for (const f of g.files) {
    signal?.throwIfAborted(); const had = await c.match(keyOf(f)); let b = had ? new Uint8Array(await had.arrayBuffer()) : null;
    if (b && await right(f, b)) on(f.size); else { if (had) await c.delete(keyOf(f)); b = await bring(f, { fetcher, signal, on }); await c.put(keyOf(f), new Response(b)); }
    out[f.name] = b.buffer;
  }
  return out;
}

/** the page a game runs in. It has no address of its own (sandbox), its rules allow only what it was handed, and the ways round them (a call between browsers) are taken away before the game starts */
export function page(g) {
  const run = () => {
    for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport']) { try { Object.defineProperty(window, k, { value: undefined }); } catch { /* not here */ } }
    addEventListener('message', function start(e) {
      if (e.source !== parent || !e.data || !e.data.files) return; removeEventListener('message', start);
      const { files, first, loader } = e.data, at = {}; for (const [n, b] of Object.entries(files)) at[n] = URL.createObjectURL(new Blob([b]));
      const X = XMLHttpRequest; window.XMLHttpRequest = class extends X { open(m, u) { super.open('GET', at[String(u).split('/').pop()] || 'blob:null/none', true); } };
      const code = (t) => { const s = document.createElement('script'); s.textContent = t; document.body.append(s); return s; }, text = (b) => new TextDecoder().decode(b);
      code(text(files[loader]));
      const U = window.UnityLoader; U.loadCode = (M, bytes, done, how) => { const id = 'c' + Math.random().toString(36).slice(2), s = code((how && how.isModularized ? '' : 'UnityLoader["' + id + '"]=') + text(bytes)); s.id = id; M.deinitializers.push(() => { delete U[id]; }); done(id, null); };
      const say = (x) => parent.postMessage(x, '*');
      U.Error.handler = (x) => { say({ failed: String((x && x.message) || x).slice(0, 300) }); return true; };
      U.instantiate('game', 'https://game.invalid/' + first, { onProgress: (_i, p) => { say({ part: p }); } });
    });
    parent.postMessage({ ready: true }, '*');
  };
  const rules = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src blob:; worker-src blob:; img-src blob: data:; media-src blob: data:; base-uri 'none'; form-action 'none'";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${rules}"><meta name="referrer" content="no-referrer"><title>${g.name}</title><style>html,body,#game{margin:0;width:100%;height:100%;overflow:hidden;background:#000}canvas{display:block;width:100%!important;height:100%!important}</style></head><body><div id="game"></div><script>(${run})()</script></body></html>`;
}
/** hand the files to the frame once it says it is there; -> stop() */
export function play(frame, g, files, { part = () => {}, failed = () => {} } = {}) {
  const hear = (e) => {
    if (e.source !== frame.contentWindow || !e.data) return;
    if (e.data.ready) frame.contentWindow.postMessage({ files, first: g.start, loader: g.loader }, '*', Object.values(files));
    else if (typeof e.data.part === 'number') part(e.data.part); else if (typeof e.data.failed === 'string') failed(e.data.failed);
  };
  addEventListener('message', hear); frame.setAttribute('sandbox', 'allow-scripts allow-pointer-lock'); frame.srcdoc = page(g);
  return () => { removeEventListener('message', hear); frame.remove(); };
}
