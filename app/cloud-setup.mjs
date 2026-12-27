// cloud-setup.mjs: set up a person's own inbox entirely from a web page. Cloudflare's API does not answer browsers, so the page makes its OWN sealed
// (TLS) connection to it with libcurl.js, and a blind pipe (pipe/server.mjs) carries the sealed bytes. Cloudflare's certificate is checked here, in
// the page: a pipe that tried to stand in for Cloudflare would be refused.
import './vendor/pipe/no-wasm.mjs';
import { libcurl } from './vendor/pipe/libcurl.mjs';
import { setUpInbox, latestApp, connectionCode } from './setup/flow.mjs';
import { sha256 } from './vendor/pharos/core.mjs';

const $ = (id) => document.getElementById(id);
const show = (id) => { for (const s of ['ask', 'working', 'done']) $(s).hidden = s !== id; };

// the pipe's address comes from the app's own config; a link can only point at one on this computer (for trying it out)
function pipeAddress() {
  const local = new URLSearchParams(location.search).get('pipe');
  let u; try { u = new URL(local || window.EODB_PIPE || ''); } catch { return null; }
  const here = ['localhost', '127.0.0.1'].includes(u.hostname);
  if (local ? !here : !(u.protocol === 'wss:' || here)) return null;
  return u.href.endsWith('/') ? u.href : `${u.href}/`;
}

let loaded = null;
export function carrier(pipe) {
  loaded ||= new Promise((resolve, reject) => {
    document.addEventListener('libcurl_load', () => resolve(), { once: true });
    document.addEventListener('libcurl_abort', () => reject(new Error('The secure connection could not be prepared.')), { once: true });
    libcurl.load_wasm(new URL('./vendor/pipe/libcurl.wasm', import.meta.url).href);
  });
  return loaded.then(() => {
    libcurl.set_websocket(pipe); libcurl.transport = 'wsproxy';
    return async (url, init = {}) => {
      if (!url.startsWith('https://api.cloudflare.com/')) throw new Error('Only Cloudflare’s API goes through the pipe.');
      try { return await libcurl.fetch(url, { method: init.method || 'GET', headers: init.headers, body: init.body }); }
      catch (e) { throw new Error(`Could not reach Cloudflare securely: ${e && e.message || e}`); }
    };
  });
}

const pipe = pipeAddress();
if (!pipe) { $('error').textContent = 'This copy of Foldbase has no setup helper. Use the desktop app or the setup command instead.'; $('accept').disabled = true; }
$('accept').onchange = (e) => { $('go').disabled = !e.target.checked; };
let busy = false;
addEventListener('beforeunload', (e) => { if (busy) e.preventDefault(); });

$('go').onclick = async () => {
  $('go').disabled = true; $('error').textContent = ''; busy = true; show('working');
  const done = (r) => {
    show('done');
    $('claim').href = r.claimUrl; $('by').textContent = r.claimBy ? `Claim it before ${new Date(r.claimBy).toLocaleTimeString()}.` : 'Claim it within the hour.';
    if (r.url && r.appCommit) { $('app').hidden = false; $('appurl').href = r.url; $('appurl').textContent = r.url; }
    $('ready').hidden = !r.url;
    if (r.url) { const code = connectionCode(r.url, r.operatorToken); $('code').value = code; $('connect').href = `./#cloud=${code}`; $('slow').hidden = r.answering; if (!r.answering && r.switched === false) $('slow').textContent = 'Installed, but its web address is off. After claiming: Cloudflare dashboard, Workers & Pages, this program, Settings, Domains & Routes, turn on workers.dev.'; }
  };
  try {
    // the version this very page came from, if it says; otherwise the latest published one
    const here = async () => { const r = await fetch('./version.json', { cache: 'no-store' }).catch(() => null); const sha = r && r.ok ? (await r.json()).sha : null; return /^[0-9a-f]{40}$/.test(sha || '') ? sha : latestApp(); };
    const appCommit = $('own').checked ? await here() : null;
    done(await setUpInbox({
      acceptTerms: $('accept').checked, name: $('name').value, appCommit, sha256,
      modules: async (m) => { const r = await fetch(new URL(`./${m}`, import.meta.url), { cache: 'no-cache' }); if (!r.ok) throw new Error('Part of the inbox program did not load.'); return r.text(); },
      onStep: (s) => { $('step').textContent = `${s}…`; },
      fetcher: await carrier(pipe), reach: (url) => fetch(url),
    }));
  } catch (e) {
    $('error').textContent = e.message;
    if (e.claimUrl) done({ claimUrl: e.claimUrl, claimBy: e.claimBy }); else { show('ask'); $('go').disabled = false; busy = false; }
  }
};
document.addEventListener('click', (e) => { const id = e.target.dataset && e.target.dataset.copy; if (!id) return; $(id).select(); navigator.clipboard.writeText($(id).value).then(() => { e.target.textContent = 'Copied'; }); });

/* ---- driven by Foldbase: the same setup inside a hidden frame, so the person presses one button there. Only a page of this same origin can drive it. ---- */
if (window.parent !== window && new URLSearchParams(location.search).has('embed')) {
  const tell = (m) => window.parent.postMessage({ cloudSetup: m }, location.origin);
  let started = false;
  addEventListener('message', async (e) => {
    if (e.origin !== location.origin || e.source !== window.parent || !e.data?.cloudStart || started) return;
    const { accept, name, own } = e.data.cloudStart;
    if (accept !== true || !pipe) return tell({ error: pipe ? 'Cloudflare’s terms were not accepted.' : 'This copy of Foldbase has no setup helper.' });
    started = true;
    try {
      const here = async () => { const r = await fetch('./version.json', { cache: 'no-store' }).catch(() => null); const sha = r && r.ok ? (await r.json()).sha : null; return /^[0-9a-f]{40}$/.test(sha || '') ? sha : latestApp(); };
      const out = await setUpInbox({
        acceptTerms: true, name, appCommit: own ? await here() : null, sha256,
        modules: async (m) => { const r = await fetch(new URL(`./${m}`, import.meta.url), { cache: 'no-cache' }); if (!r.ok) throw new Error('Part of the inbox program did not load.'); return r.text(); },
        onStep: (step) => tell({ step }), fetcher: await carrier(pipe), reach: (url) => fetch(url),
      });
      tell({ done: { url: out.url, code: connectionCode(out.url, out.operatorToken), claimUrl: out.claimUrl, claimBy: out.claimBy, answering: out.answering } });
    } catch (err) { started = false; tell({ error: err.message, claimUrl: err.claimUrl, claimBy: err.claimBy }); }
  });
  tell({ ready: true });
}
