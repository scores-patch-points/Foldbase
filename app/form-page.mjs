// form-page.mjs: what form.html does. The link's fragment (never sent to any server) names the homeserver, the form's room and the key that opens its
// definition. This device gets a Matrix account of its own the first time, and keeps it.
import { runForm, sealReply } from './forms.mjs';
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

async function main() {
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
  runForm({ id: form.id, def: form.def, theme: form.theme, pub: form.pub }, sealReply, async (reply) => {
    const now = await M.readForm({ account: who.account, room, key });
    if (!now.open) throw new Error('This form is closed.');
    await M.sendReply({ account: who.account, form, sealed: reply.sealed, progress: (reply.progress ||= {}) });
  });
}
addEventListener('hashchange', () => location.reload());
main().catch((e) => say(e && e.message && !/fetch|network/i.test(e.message) ? e.message : 'Could not reach the server. Reload to try again.'));
