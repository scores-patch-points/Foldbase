// locked-page.mjs: a page that anybody can fetch and only people with a code can read, until the code is withdrawn. A reader sees a plain web page that asks for a code: no account, no app, no name of ours.
//
//   the page         its own small script and the writing, sealed under a key K made for it. The person's always-on server shows it (inbox/server.mjs or its Cloudflare twin, at /f/, as a form's page), and IPFS too if they ask for that
//   the link         the page's address, and after the # a secret L, which a browser sends to nobody
//   the code         one for each reader, made here, ten characters. Told to them another way than the link
//   that server      keeps K for each reader, locked under L AND the code, and hands it over only to who proves the code
//
// So the server, or a copy, or the link, or the code, alone opens nothing. WITHDRAWING deletes a reader's copy of K at the server: from then on the link and the code open nothing.
// What cannot be undone: a reader who already opened it may have kept the writing, or K, which opens the copy they had. A changed page gets a new K, which a withdrawn reader is not given.
// Whoever serves the page serves its script, and could change it to keep the code and the writing: for that risk there is no cure in a browser. It is why the person's own server serves it, and not a public IPFS gateway (which also would not load, 2026-12-30).
import { contentOf, PAGE_CSS, cleanPage } from './publish-site.mjs';
import { onIpfs } from './site-hosts.mjs';

const te = new TextEncoder(), subtle = () => globalThis.crypto.subtle, random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join(''), unhex = (s) => Uint8Array.from(s.match(/../g) || [], (h) => parseInt(h, 16));   // regex-ok: hex format
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const join = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of p) { o.set(x, at); at += x.length; } return o; };
export const ROUNDS = 600_000;   // PBKDF2-SHA512, as recovery.mjs
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';   // none that look alike
export const MOST_READERS = 200;

export function newCode() { let s = ''; while (s.length < 10) for (const b of random(16)) if (b < 248 && s.length < 10) s += LETTERS[b % 31]; return `${s.slice(0, 5)}-${s.slice(5)}`; }

/** what a code and the link's secret make: who is asking, the proof, and the lock on K. Runs in the reader's browser too (its source is written into the page), so it uses nothing from outside itself */
export async function derive(code, secret, at, rounds, crypt) {
  const t = new TextEncoder(), clean = String(code).toUpperCase().split('').filter((c) => '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'.includes(c)).join('');
  const salt = new Uint8Array([...t.encode('locked-page/1|' + at + '|'), ...secret]);
  const bits = new Uint8Array(await crypt.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations: rounds }, await crypt.importKey('raw', t.encode(clean), 'PBKDF2', false, ['deriveBits']), 640));
  const h = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
  return { id: h(bits.slice(0, 16)), proof: h(bits.slice(16, 48)), lock: await crypt.importKey('raw', bits.slice(48, 80), 'AES-GCM', false, ['encrypt', 'decrypt']) };
}

/** the page's script: ask for the code, ask each server, open. Written into the page from its source */
export async function runLocked(cfg, make) {
  const $ = (id) => document.getElementById(id), un = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), C = crypto.subtle;
  const say = (t) => { $('say').textContent = t; }, secret = (() => { try { const b = un(location.hash.slice(1).split('-').join('+').split('_').join('/')); return b.length === 32 ? b : null; } catch (e) { return null; } })();
  if (!secret) { $('ask').hidden = true; return say('This link is incomplete. Ask for it again.'); }
  $('ask').onsubmit = async (e) => {
    e.preventDefault(); const code = $('code').value; if (!code.trim()) return; $('go').disabled = true; say('Opening\u2026');
    const word = await (async () => {
      const k = await make(code, secret, cfg.at, cfg.rounds, C); let no = false, busy = false;
      for (const server of cfg.servers) {
        let r; try { r = await fetch(server + '/k/' + cfg.at, { method: 'POST', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ r: k.id, p: k.proof }), signal: AbortSignal.timeout(20000) }); } catch (x) { continue; }
        if (r.status === 429) { busy = true; continue; } if (r.status === 403 || r.status === 404) { no = true; continue; } if (!r.ok) continue;
        try {
          const w = un((await r.json()).key), t = new TextEncoder(), keys = new Uint8Array(await C.decrypt({ name: 'AES-GCM', iv: w.slice(0, 12), additionalData: t.encode(cfg.at) }, k.lock, w.slice(12))), sealed = un(cfg.sealed);
          for (let i = 0; i + 32 <= keys.length; i += 32) try {
            const text = new TextDecoder().decode(await C.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12), additionalData: t.encode(cfg.at) }, await C.importKey('raw', keys.slice(i, i + 32), 'AES-GCM', false, ['decrypt']), sealed.slice(12))), page = JSON.parse(text);
            document.title = page.title || 'Page'; $('main').innerHTML = page.html; return '';   // the writing was made safe where it was sealed (publish-site.mjs), and the page's policy runs no script but this one
          } catch (x) { /* the other key */ }
          return 'This page has just changed. Reload it in a few minutes.';
        } catch (x) { /* not for us */ }
      }
      return no ? 'That code does not open this page.' : busy ? 'Too many tries. Wait ten minutes.' : 'This page cannot be opened right now. Try again later.';
    })().catch(() => 'This page cannot be opened right now. Try again later.');
    if (word) { say(word); $('go').disabled = false; }
  };
}

const CSS = PAGE_CSS + '#ask{display:flex;gap:.5rem;margin:1rem 0}#code{font:inherit;padding:.5rem;flex:1;min-width:0;border:1px solid #888;border-radius:6px}#go{font:inherit;padding:.5rem 1rem}';
/** the whole page, one file. Nothing in it says who made it or with what; `servers` are where it asks */
export async function pageHtml(cfg) {
  const safe = (s) => s.replaceAll('<', '\\u003c'), script = `(${runLocked.toString()})(${safe(JSON.stringify(cfg))}, ${derive.toString()});`;
  if (script.toLowerCase().includes('</script')) throw new Error('that page cannot be made');
  const own = `'sha256-${b64(new Uint8Array(await subtle().digest('SHA-256', te.encode(script))))}'`;
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${own}; style-src 'unsafe-inline'; connect-src ${cfg.servers.join(' ')}; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>Private page</title><style>${CSS}</style></head>\n<body><main id="main"><h1>Private page</h1><p>Enter the code you were given.</p><form id="ask"><input id="code" aria-label="Code" autocomplete="off" autocapitalize="characters" spellcheck="false" autofocus><button id="go">Open</button></form><p id="say" role="status"></p><noscript>This page needs JavaScript.</noscript></main><script>${script}</script></body></html>\n`;
}

/* ---- the owner's side. `lock` is kept with the website's secrets on this device: { at, link, name, secret, keys: [now, before], readers: [{ name, code, gone? }], servers: [origins], page } ---- */
const seal = async (key, at, bytes) => { const iv = random(12); return join(iv, new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(at) }, key, bytes))); };
const aes = (k) => subtle().importKey('raw', k, 'AES-GCM', false, ['encrypt']);
export const newLock = () => ({ at: hex(random(16)), link: hex(random(32)), secret: hex(random(32)), name: '', keys: [], readers: [], servers: [], page: '' });
const after = (lock) => `#${b64(unhex(lock.link)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
export const linkOf = (lock) => `${lock.servers[0]}/f/${lock.at}${after(lock)}`;
export const ipfsLinkOf = (lock) => (lock.ipfs && lock.name ? `ipns://${lock.name}/${after(lock)}` : '');
const bodyOf = (page) => { const p = cleanPage(page); return JSON.stringify({ title: p.title, html: contentOf(p) }); };
export const stale = (lock, page) => lock.page !== bodyOf(page);

/** what the servers are to hold: the readers who are not withdrawn, each with K locked for them */
export async function readersFor(lock, rounds = ROUNDS) {
  const out = {}, keys = join(...lock.keys.map(unhex));
  for (const r of lock.readers.filter((x) => !x.gone)) { const k = await derive(r.code, unhex(lock.link), lock.at, rounds, subtle()); out[k.id] = { proof: hex(new Uint8Array(await subtle().digest('SHA-256', te.encode(k.proof)))), key: b64(await seal(k.lock, lock.at, keys)) }; }
  return out;
}
/** tell every server who may read now. Each that did not hear is named: until it does, a withdrawn code still works there */
export async function tell(lock, boxes, rounds) {
  const readers = await readersFor(lock, rounds), missed = [];
  for (const origin of lock.servers) { const box = boxes.find((b) => b.server === origin); try { if (!box) throw new Error('not connected'); await (Object.keys(readers).length ? box.lock(lock.at, readers) : box.unlock(lock.at)); } catch (e) { missed.push(`${new URL(origin).host}: ${e.message}`); } }
  if (missed.length) throw Object.assign(new Error(`Not done yet at ${missed.join(', ')}. Try again.`), { code: 'missed' });
  lock.readers = lock.readers.filter((r) => !r.gone);
}
/** put the page up, or up again as it is now, for its readers. `boxes`: this person's always-on servers ({ server, lock, unlock, put, off }). On IPFS too where `lock.ipfs` */
export async function putLocked(lock, page, { ipfs, boxes, save, rounds = ROUNDS }) {
  if (!boxes.length) throw new Error('This needs an always-on server. Add one under My cloud.');
  const body = bodyOf(page);
  lock.servers = [...new Set([...lock.servers, ...boxes.map((b) => b.server)])];
  if (body !== lock.page || !lock.keys.length) lock.keys = [hex(random(32)), ...lock.keys].slice(0, 2);   // the one before still opens the page as it was, while the new one spreads
  await save(); await tell(lock, boxes, rounds);
  const sealed = b64(await seal(await aes(unhex(lock.keys[0])), lock.at, te.encode(body)));
const html = await pageHtml({ at: lock.at, rounds, servers: lock.servers, sealed });
  for (const origin of lock.servers) { const box = boxes.find((b) => b.server === origin); if (box) await box.put(lock.at, html); }
  if (lock.ipfs) lock.name = await onIpfs(ipfs, lock.secret, [{ path: 'index.html', text: html }]);
  lock.page = body; await save(); return linkOf(lock);
}
export async function addReader(lock, name, { boxes, save, rounds }) { if (lock.readers.length >= MOST_READERS) throw new Error('That is the most readers one page can have.'); const r = { name: String(name).trim().slice(0, 80) || 'Reader', code: newCode() }; lock.readers.push(r); await save(); if (lock.keys.length) await tell(lock, boxes, rounds); await save(); return r; }
/** kept as withdrawn until every server has heard, so that a failure is tried again and never forgotten */
export async function withdraw(lock, code, { boxes, save, rounds }) { const r = lock.readers.find((x) => x.code === code); if (r) r.gone = true; await save(); await tell(lock, boxes, rounds); await save(); }
/** nobody can open it any more, and it is no longer offered from here */
export async function endLocked(lock, { ipfs, boxes, save }) { for (const r of lock.readers) r.gone = true; await save(); await tell(lock, boxes); for (const b of boxes) if (lock.servers.includes(b.server)) await b.off(lock.at); if (lock.ipfs) { if (!ipfs) throw new Error('IPFS needs the desktop app.'); const r = await ipfs.siteEnd(lock.secret); if (r && r.error) throw new Error(r.error); } }
