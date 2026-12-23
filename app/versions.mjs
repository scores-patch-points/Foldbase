// versions.mjs: earlier versions of this app, taken straight from its public repository, and holding this device on one of them.
// A version is a commit on the main branch. Its files are fetched from GitHub and each is checked against the git hash the commit names for
// it, so what runs is exactly that commit. The copy is kept in this browser; your data is not touched.
import { TRUST, enforced, check, sha256hex } from './release.mjs';
export const REPO = 'scores-patch-points/Foldbase';   // typed gap: the one repository this app is built from
const API = `https://api.github.com/repos/${REPO}`, RAW = `https://raw.githubusercontent.com/${REPO}`;
const PIN = 'eodb-pin', SHA = /^[0-9a-f]{40}$/;   // regex-ok: commit id
/** what an earlier version lacks, by the date it was made; newest rule first */
export const CAUTIONS = [
  { before: '2026-12-05T06:35:00Z', text: 'Older than the security fixes: it has known holes. Use only to recover something.', risk: true },
  { before: '2026-12-05T06:51:00Z', text: 'Older than the fix for lost offline edits.', risk: false },
  { before: '2026-12-05T07:20:00Z', text: 'Older than device removal: if you have removed a device, this can re-open sharing.', risk: true },
];
export const cautions = (at) => CAUTIONS.filter((c) => Date.parse(at) < Date.parse(c.before));
const MIME = { html: 'text/html; charset=utf-8', mjs: 'text/javascript', js: 'text/javascript', json: 'application/json', webmanifest: 'application/manifest+json', css: 'text/css', png: 'image/png', svg: 'image/svg+xml', md: 'text/plain; charset=utf-8', wasm: 'application/wasm' };
const SKIP = ['app/test/', 'app/deploy/', 'app/mailbox/', 'app/reticulum/'];

async function ask(url) { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status === 403 ? 'GitHub is limiting requests from this network: try again in an hour' : `GitHub did not answer (${r.status})`); return r.json(); }
export async function list(count = 30) { return (await ask(`${API}/commits?sha=main&path=app&per_page=${count}`)).map((c) => ({ sha: c.sha, at: c.commit.committer.date, title: c.commit.message.split('\n')[0] })); }
export async function running() { try { const r = await fetch('./version.json', { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch (e) { return null; } }
export async function pin() { try { const r = await (await caches.open(PIN)).match('/__pin'); return r ? await r.json() : null; } catch (e) { return null; } }

const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function gitHash(bytes) { const head = new TextEncoder().encode(`blob ${bytes.length}\0`), all = new Uint8Array(head.length + bytes.length); all.set(head); all.set(bytes, head.length); return hex(await crypto.subtle.digest('SHA-1', all)); }

/** the signed approval of a commit, or null. It lives beside app/, not in it, so publishing one does not change the version it approves. */
export async function releaseFor(sha) { if (!SHA.test(sha)) return null; const r = await fetch(`${RAW}/main/releases/${sha}.json`, { cache: 'no-store' }); if (r.status === 404) return null; if (!r.ok) throw new Error(`GitHub did not answer (${r.status})`); return r.json(); }

/** fetch one version and hold this device on it. Nothing changes unless every file arrives and checks out. */
export async function use(version, say = () => {}, { trust = TRUST, kept = false } = {}) {
  if (!SHA.test(version.sha)) throw new Error('not a commit');
  let release = null;
  if (enforced(trust)) { release = await releaseFor(version.sha); await check(release, version.sha, trust); }
  const tree = await ask(`${API}/git/trees/${version.sha}?recursive=1`);
  const files = tree.tree.filter((f) => f.type === 'blob' && f.path.startsWith('app/') && !SKIP.some((s) => f.path.startsWith(s)));
  if (tree.truncated || !files.some((f) => f.path === 'app/index.html')) throw new Error('that version has no app to run');
  if (release && (Object.keys(release.files).length !== files.length || files.some((f) => !Object.hasOwn(release.files, f.path)))) throw Object.assign(new Error('its files are not the ones that were approved'), { unapproved: true });
  const name = `eodb-v-${version.sha}`; await caches.delete(name); const cache = await caches.open(name); let done = 0;
  try {
    const queue = [...files];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        const r = await fetch(`${RAW}/${version.sha}/${f.path.split('/').map(encodeURIComponent).join('/')}`); if (!r.ok) throw new Error(`could not fetch ${f.path} (${r.status})`);
        const bytes = new Uint8Array(await r.arrayBuffer()); if (await gitHash(bytes) !== f.sha) throw new Error(`${f.path} does not match that version`);
        if (release && await sha256hex(bytes) !== release.files[f.path]) throw Object.assign(new Error(`${f.path} is not what was approved`), { unapproved: true });
        await cache.put(`/${f.path.slice(4)}`, new Response(bytes, { headers: { 'content-type': MIME[f.path.split('.').pop()] || 'application/octet-stream' } }));
        say(`Fetching ${++done} of ${files.length} files…`);
      }
    }));
  } catch (e) { await caches.delete(name); throw e; }
  await (await caches.open(PIN)).put('/__pin', new Response(JSON.stringify({ sha: version.sha, at: release ? release.at : version.at, title: version.title, ...(kept ? { kept: true } : {}) })));
  for (const k of await caches.keys()) if (k.startsWith('eodb-v-') && k !== name) await caches.delete(k);
}
export async function latest() { await caches.delete(PIN); for (const k of await caches.keys()) if (k.startsWith('eodb-v-')) await caches.delete(k); }

/** keep an open app current: when a new version is deployed, reload at a quiet moment, or offer it where reloading would interrupt. */
export function autoUpdate({ quiet, locked, offer, every = 5 * 60 * 1000, trust = TRUST, block = () => location.replace('./versions.html?unapproved') }) {
  if (enforced(trust)) return keepUntilAsked({ offer, every, trust, block });
  let mine = null, ready = false, lastTouch = Date.now();
  for (const k of ['keydown', 'pointerdown', 'input']) addEventListener(k, () => { lastTouch = Date.now(); }, true);
  const apply = () => { if (!ready || !quiet()) return; if (locked() ? false : document.hidden || Date.now() - lastTouch > 60000) location.reload(); else offer(); };
  const check = async () => {
    if (await pin()) return;                       // held on a version: nothing moves until the person says
    const v = await running(); if (!v || !v.sha) return;
    if (!mine) { mine = v.sha; return; }
    if (v.sha !== mine) { ready = true; navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {}); apply(); }
  };
  check(); setInterval(check, every); setInterval(apply, 15000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) apply(); else check(); });
  addEventListener('online', check);
  return check;
}

/** once releases are signed: nothing moves by itself. An approved version running here is held; a newer approved one is offered, never applied.
 * With nothing approved held and an unapproved version running, the app is left for the versions page. A GitHub that does not answer changes nothing. */
function keepUntilAsked({ offer, every, trust, block }) {
  let busy = false;
  const check_ = async () => {
    if (busy) return;
    busy = true;
    try {
      const [held, now] = await Promise.all([pin(), running()]);
      if (!now || !now.sha) return;
      if (!held) await use({ sha: now.sha, at: now.at }, () => {}, { trust, kept: true });
      else if (now.sha !== held.sha) { const r = await releaseFor(now.sha); await check(r, now.sha, trust); if (Date.parse(r.at) > Date.parse(held.at)) offer(r); }   // an older approved one is not news
    } catch (e) { if (e.unapproved && !(await pin())) block(e); } finally { busy = false; }
  };
  check_(); setInterval(check_, every); addEventListener('online', check_);
  return check_;
}
