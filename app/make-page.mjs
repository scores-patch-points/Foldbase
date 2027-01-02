// make-page.mjs: make a page and put it on IPFS (make.html here, hyphae.social/make there). In the desktop app this computer keeps it, with no account (`host`: foldbaseHost.places); in a browser the person's own account at Pinata does.
// The key to that account goes to Pinata and nowhere else, and is not kept by us: the browser offers to keep it, as it does a password.
// Typed gaps: a changed page has a new address. Links in a page do nothing at hyphae.social. No upload to a real account was tried by us.
import { SITE, OPEN, MOST, compose, framed, addressOf, take, toPinata, PINATA } from './one-page.mjs';

/** a picture small enough to be part of the page: a data: address, smaller until it fits */
async function pictureOf(win, file, room) {
  const im = await win.createImageBitmap(file).catch(() => { throw new Error('That picture cannot be read.'); }), c = win.document.createElement('canvas');
  for (let side = 1400, q = 0.82; side > 200; side *= 0.8, q -= 0.04) { const k = Math.min(1, side / Math.max(im.width, im.height)); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height); const u = c.toDataURL('image/jpeg', q); if (u.length < room) return u; } throw new Error('That picture is too large.');
}
export function draw(doc, { open = OPEN, host = null, go, gates, waitMs = 5000 } = {}) {
  const win = doc.defaultView, $ = (s) => doc.querySelector(s), say = (t) => { $('#said').textContent = t; }, size = (t) => new TextEncoder().encode(t).length, net = { ...(go && { go }), ...(gates && { gates }) }; let picture = '', own = '', busy = false;
  const el = (t, o = {}, ...kids) => { const e = doc.createElement(t); for (const [k, v] of Object.entries(o)) k in e ? e[k] = v : e.setAttribute(k, v); e.append(...kids); return e; }, link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
  const text = () => own || compose({ title: $('#title').value.trim(), words: $('#words').value, picture, about: $('#about').value.trim() }), empty = () => !own && !picture && !$('#title').value.trim() && !$('#words').value.trim();
  const look = () => { const f = $('#seen'); f.hidden = empty(); if (!f.hidden) f.srcdoc = framed(text()); }; let t = 0; const soon = () => { clearTimeout(t); t = setTimeout(look, 300); }; for (const s of ['#title', '#words', '#about']) $(s).oninput = soon;
  $('#picture').onchange = async (e) => { const f = e.target.files[0]; picture = ''; say(''); if (f) try { picture = await pictureOf(win, f, MOST - 20_000 - size($('#words').value) * 2); } catch (x) { say(x.message); e.target.value = ''; } $('#aboutrow').hidden = !picture; look(); };
  $('#file').onchange = async (e) => { const f = e.target.files[0]; own = ''; say(''); if (f && f.size > MOST) { say('That file is over 256 KB.'); e.target.value = ''; } else if (f) own = await f.text(); $('#write').hidden = !!own; look(); };
  $('#here').hidden = !host; $('#account').hidden = !!host; if (!open) $('#soon').hidden = false; $('#join').href = PINATA.join; $('#keys').href = PINATA.keys;
  const mine = async () => { if (!host) return; const L = await host.pages().catch(() => []); $('#mine').hidden = !L.length; $('#list').replaceChildren(...L.map((p) => el('li', {}, link(SITE + '?' + p.cid, p.title || 'A page'), el('button', { type: 'button', onclick: async (e) => { if (!win.confirm('Stop keeping this page? Copies others kept stay.')) return; e.target.disabled = true; const r = await host.pageEnd(p.cid); if (r && r.error) say(r.error); mine(); } }, 'Remove')))); }; mine();
  async function seen(cid, at) { for (let i = 0; i < 60; i++) { if (await take(cid, { ...net, ms: 15_000 })) { at.textContent = 'It is up. Anyone can see it.'; return; } await new Promise((r) => setTimeout(r, waitMs)); } at.textContent = 'Nobody can see it yet. It can take longer.'; }
  $('form').onsubmit = async (ev) => {
    ev.preventDefault(); if (busy) return; if (empty()) { say('Write something first.'); $('#title').focus(); return; } const html = text(), key = $('#key').value.trim(), title = $('#title').value.trim(); if (size(html) > MOST) { say('The page is over 256 KB. Make it shorter.'); return; } if (!host && !key) { say('It needs your key.'); $('#key').focus(); return; }
    busy = true; $('#go').disabled = true; say(host ? 'Putting it up\u2026 The first time takes a minute.' : 'Putting it up\u2026'); $('#done').replaceChildren();
    try {
      let cid; if (host) { const r = await host.page(html, title); if (r.error) throw new Error(r.error); cid = r.cid; if (cid !== await addressOf(new TextEncoder().encode(html))) throw new Error('It was not kept as it is.'); } else cid = await toPinata(html, key, title || 'page', net); say(''); mine();
      const url = SITE + '?' + cid, at = el('p', { role: 'status' }, 'Waiting until others can see it\u2026'), copy = el('button', { type: 'button', className: 'main', onclick: async () => { try { await win.navigator.clipboard.writeText(url); copy.textContent = 'Copied'; } catch { win.getSelection().selectAllChildren(where); copy.textContent = 'Selected'; } } }, 'Copy link'), where = el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url);
      $('#done').append(el('h2', { tabIndex: -1 }, 'Your page'), at, el('p', { className: 'url' }, where), copy, el('p', {}, link(SITE + 'own-name#' + cid, 'Use your own domain'))); $('#done h2').focus(); seen(cid, at);
    } catch (e) { say(e.message); } finally { busy = false; $('#go').disabled = false; }
  };
}
