// form-page.mjs: what form.html does. The link's fragment (never sent to any server) names the homeserver, the form's room and the key that opens its
// definition. This device gets a Matrix account of its own the first time, and keeps it.
import { runForm, sealWith, themeOf } from './forms.mjs';
import { readLink } from './forms-google.mjs';
import { openShort, projectOf } from './mini/links.mjs';
import { sendOrKeep, flush } from './mini/outbox.mjs';
import * as M from './forms-matrix.mjs';

const note = document.getElementById('note');
const say = (t) => { note.textContent = t; note.hidden = !t; };

const safeHs = (s) => { const u = new URL(s); if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('This link is not safe: its server is not https.'); return u.origin; };

async function accountFor(hs) {
  const key = `foldbase-form-account:${hs}`;
  try { const a = JSON.parse(localStorage.getItem(key) || 'null'); if (a && a.token) return { account: a, kept: true, key }; } catch { /* private window: a new one */ }
  const account = await M.register(hs);
  try { localStorage.setItem(key, JSON.stringify(account)); } catch { /* kept for this visit only */ }
  return { account, kept: false, key };
}

// a form whose answers go to its owner's Google Form: everything it needs is in the link, and nothing is asked of any server until Send
async function google(form) {
  const look = form.look;
  document.title = (typeof form.def.title === 'string' && form.def.title) || 'Form';
  const style = document.createElement('style'); style.textContent = `html,body{background:${look.background};font-family:${look.font}}#note{background:${look.card};color:${look.text};border-top:2px solid ${look.accent}}`; document.head.appendChild(style);
  say('');
  runForm({ id: form.id, def: form.def, theme: themeOf(look), pub: form.pub }, sealWith, (reply) => sendOrKeep(form, reply.sealed));
}

const link_ = (hash) => new URLSearchParams(hash.slice(1));
async function main() {
  // on a mini site: keep the page for next time with no network
  if (document.documentElement.hasAttribute('data-mini') && navigator.serviceWorker) navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (link_(location.hash).get('g')) return google(await readLink(link_(location.hash).get('g')));
  const short = /^\/f\/([A-Za-z0-9_-]{8})$/.exec(location.pathname);   // regex-ok: a short code
  if (short) return google(await openShort({ project: await projectOf(location.origin, (u) => fetch(u)), code: short[1], key: location.hash.slice(1) }));
  const link = new URLSearchParams(location.hash.slice(1)), room = link.get('r'), key = link.get('k');
  if (!link.get('s') || !room || !key) throw new Error('This link is incomplete.');
  const hs = safeHs(link.get('s'));
  let who = await accountFor(hs), form;
  try { form = await M.readForm({ account: who.account, room, key }); }
  catch (e) {
    if (e.status !== 401 || !who.kept) throw e;   // the kept account was removed on the server: make another
    localStorage.removeItem(who.key); who = await accountFor(hs); form = await M.readForm({ account: who.account, room, key });
  }
  if (!form.open) throw new Error('This form is closed.');
  document.title = (typeof form.def.title === 'string' && form.def.title) || 'Form';
  const style = document.createElement('style'); style.textContent = `html,body{background:${form.look.background};font-family:${form.look.font}}#note{background:${form.look.card};color:${form.look.text};border-top:2px solid ${form.look.accent}}\n${form.look.css || ''}`; document.head.appendChild(style);
  say('');
  runForm({ id: form.id, def: form.def, theme: form.theme, pub: form.pub }, sealWith, async (reply) => {
    const now = await M.readForm({ account: who.account, room, key });
    if (!now.open) throw new Error('This form is closed.');
    await M.sendReply({ account: who.account, form, sealed: reply.sealed, progress: (reply.progress ||= {}) });
  });
}
addEventListener('hashchange', () => location.reload());
// answers saved while offline go when the page is open and the network is back
addEventListener('online', () => flush().catch(() => {}));
flush().catch(() => {});
main().catch((e) => say(e && e.message && !/fetch|network/i.test(e.message) ? e.message : 'Could not reach the server. Reload to try again.'));
