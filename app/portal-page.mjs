// portal-page.mjs: what portal.html does: the person's node, in this browser (portal-node.mjs). The secret comes from a passkey where the browser
// can do that, else from a recovery key the person saves; with either, any browser is the same node again. Everything a provider sent is put on
// the page as text, never as markup.
import * as P from './portal.mjs';
import * as Node from './portal-node.mjs';
import * as Login from './keys/ins-pattern/keylogin.mjs';
import { newRecoveryKey } from './keys/ins-figure/recovery.mjs';

const KEPT = 'foldbase-node', COPY = 'foldbase-node-copy';   // the second is use-page.mjs's: what this device has of the account, sent or not
const main = document.getElementById('portal');
// foldbase.org serves files and nothing else, so what a relay does goes to our own server (as index.html's FILES_ONLY)
const here = { 'https://foldbase.org': 'https://matrix.foldbase.org/relay', 'https://www.foldbase.org': 'https://matrix.foldbase.org/relay' }[location.origin] || location.origin;
const hex = P.hex, bytes = P.unhex;
const kept = () => { try { return JSON.parse(localStorage.getItem(KEPT) || 'null'); } catch { return null; } };
const keep = (v) => localStorage.setItem(KEPT, JSON.stringify(v));
const el = (tag, attrs = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (k === 'on') for (const [name, fn] of Object.entries(v)) node.addEventListener(name, fn); else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  node.append(...kids.filter((x) => x != null && x !== false));
  return node;
};
const copyHere = () => { try { const c = JSON.parse(localStorage.getItem(COPY) || 'null'); return c && me && c.of === me.secret.slice(0, 16) ? c.account : null; } catch { return null; } };
const keepHere = (a) => { try { localStorage.setItem(COPY, JSON.stringify({ of: me.secret.slice(0, 16), account: a })); } catch { /* the server has it */ } };
/** the account as the server has it, with what this device has not sent yet */
const fetched = async () => { const there = await Node.loadAccount(relay, secret), mine = copyHere(); return mine ? (there ? Node.joined(mine, there) : mine) : there; };
const show = (...nodes) => main.replaceChildren(...nodes.filter(Boolean));
const quiet = (label, run) => el('button', { class: 'quiet', type: 'button', on: { click: () => run().catch(fail) } }, label);
const spaced = (code) => `${code.slice(0, 3)} ${code.slice(3)}`;

let me = null, secret = null, relay = null, account = null, current = null, view = null, code = '', said = '', armed = '', seen = '', timer = null, busy = false;

const fail = (e) => { said = (e && e.message) || String(e); draw(); };
const save = (name, text) => { const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' })), a = el('a', { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000); };

/* ---- the secret ---- */
/** a new one: a passkey if this browser and this person will have it, else a recovery key */
async function makeSecret(label) {
  if (Login.supported()) {
    try { return { secret: hex(await Login.passkeyCreate({ label })), how: 'passkey' }; } catch { /* declined or unable: a key instead */ }
  }
  const key = newRecoveryKey();
  return { secret: hex(await Login.secretFromKey(key)), how: 'key', key, saved: false };
}
/** with the secret in hand: is there an account? */
async function open(entry) {
  me = entry; secret = bytes(me.secret); relay = me.relay;
  account = await fetched();
  if (!account) return false;
  keep(me);
  return true;
}

/* ---- ways in ---- */
function signIn(note) {
  const input = el('input', { type: 'text', 'aria-label': 'Recovery key', placeholder: 'Recovery key', autocapitalize: 'off', spellcheck: 'false' });
  const found = async (entry) => { if (!(await open(entry))) return signIn('Nothing here opens with that.'); current = account.portals[0]?.id || null; watch(); };
  show(el('h1', {}, 'Sign in'), note && el('div', { class: 'said' }, note),
    Login.supported() && el('button', { class: 'go', type: 'button', on: { click: async () => { try { await found({ secret: hex(await Login.passkeyGet()), how: 'passkey', relay: here }); } catch (e) { signIn(e.name === 'NotAllowedError' ? '' : e.message); } } } }, 'Sign in with passkey'),
    el('form', { class: 'send', on: { submit: async (ev) => { ev.preventDefault(); const s = await Login.secretFromKey(input.value); if (!s) return signIn('That is not a recovery key.'); found({ secret: hex(s), how: 'key', key: input.value.trim(), saved: true, relay: here }).catch((e) => signIn(e.message)); } } }, input, el('button', { type: 'submit' }, 'Use key')));
}
function invited(invite) {
  const button = el('button', { class: 'go', type: 'button', on: { click: async () => {
    button.disabled = true; button.textContent = 'Opening…';
    try {
      if (!me) {
        me = { ...(await makeSecret(invite.business)), relay: invite.relay };
        secret = bytes(me.secret); relay = me.relay;
        account = (await Node.loadAccount(relay, secret)) || (await Node.newAccount());
      } else account = (await Node.loadAccount(relay, secret)) || account;
      keep(me);
      await Node.accept(relay, secret, account, invite);
      current = invite.id;
      history.replaceState(null, '', location.pathname);
      watch();
    } catch (e) { if (!account?.portals.length) { me = null; account = null; localStorage.removeItem(KEPT); } show(el('h1', {}, invite.business), el('div', { class: 'said' }, e.message || String(e))); }
  } } }, me ? 'Add to my page' : 'Open my page');
  show(el('h1', {}, `${invite.business} invited you`), button, !me && quiet('I already have a page', async () => signIn('')));
}

/* ---- the page ---- */
const portal = () => account && Node.portalOf(account, current);
/** every change starts from what the server has now, so that another device's writing is not written over */
async function change(run) {
  if (busy) return;
  busy = true;
  try {
    account = (await fetched()) || account;
    await run(portal());
    said = '';
  } catch (e) { said = e.message || String(e); } finally { busy = false; armed = ''; draw(); }
}
const twice = (label, again, run) => el('button', { class: 'quiet', type: 'button', on: { click: () => { if (armed === label) { armed = ''; run(); } else { armed = label; draw(); } } } }, armed === label ? again : label);

function draw() {
  const p = portal();
  if (!p) return show(el('h1', {}, account?.portals.length ? 'Your pages' : 'Nothing here yet'), ...(account?.portals || []).map((x) => el('button', { type: 'button', on: { click: () => { current = x.id; view = null; tick().then(draw); } } }, x.invite.business)), quiet('Sign out', signOut));
  if (p.app) return drawApp(p);
  const who = p.invite.business, records = view?.records?.tables || [];
  const typed = main.querySelector('.send input')?.value || '', typing = document.activeElement?.closest?.('.send') != null;
  const input = el('input', { type: 'text', 'aria-label': 'Message', placeholder: 'Message', value: typed });
  const send = el('form', { class: 'send', on: { submit: (ev) => { ev.preventDefault(); const words = input.value; input.value = ''; change((now) => Node.say(relay, secret, account, now, words)); } } }, input, el('button', { class: 'go', type: 'submit' }, 'Send'));
  const messages = [...p.messages.map((m) => ({ ...m, mine: true })), ...(view?.messages || [])].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  show(
    el('h1', {}, who),
    said && el('div', { class: 'said', role: 'status' }, said),
    me.how === 'key' && !me.saved && el('div', { class: 'card' }, el('div', {}, 'Save your recovery key'), el('div', { class: 'key' }, me.key),
      el('button', { class: 'go', type: 'button', on: { click: () => { save('recovery key.txt', `Recovery key for your page with ${who}\n\n${me.key}\n\nOn any device: open ${location.origin}${location.pathname} and paste it.\nAnyone who has this key can open your page. It is not kept anywhere else.\n`); me.saved = true; keep(me); draw(); } } }, 'Save')),
    !p.shared && el('div', { class: 'said' }, `You have taken your key back. ${who} cannot read what you write.`),
    !records.length && p.shared && el('div', { class: 'card' }, el('div', {}, `Waiting for ${who}`), el('div', { class: 'code' }, spaced(code))),
    ...records.flatMap((t, i) => (t.rows.length ? [el('h2', {}, i === 0 ? 'Your details' : t.name), ...t.rows.map((r) => el('div', { class: 'card' }, el('dl', {}, ...t.fields.filter((f) => String(r.v[f.id]) !== '').flatMap((f) => [el('dt', {}, f.name), el('dd', {}, String(r.v[f.id]))]))))] : [])),
    el('h2', {}, 'Messages'),
    ...messages.map((m) => el('div', { class: m.mine ? 'msg mine' : 'msg' }, String(m.text))),
    send,
    el('div', { class: 'foot' },
      quiet('Download my data', async () => save(`${who} data.json`, JSON.stringify({ with: who, records: view?.records || null, theirMessages: view?.messages || [], myMessages: p.messages }, null, 2))),
      account.portals.length > 1 && quiet('All my pages', async () => { current = null; draw(); }),
      p.shared ? twice(`Take back my key from ${who}`, 'Press again to take it back', () => change((now) => Node.takeBack(relay, secret, account, now))) : quiet('Share again', async () => change((now) => Node.giveBack(relay, secret, account, now))),
      twice('Delete everything', 'Press again to delete', () => destroy()),
      quiet('Sign out', signOut)),
  );
  if (typing) { const now = main.querySelector('.send input'); now?.focus(); now?.setSelectionRange(now.value.length, now.value.length); }
}
/* an app made in Foldbase (maker.mjs, use.html): what the person entered there, and whether its maker may read it */
const turn = (f) => (navigator.locks ? navigator.locks.request('foldbase-node', f) : f());
const settled = (run) => change(async (p) => { await run(p); keepHere(account); await turn(() => Node.settle(relay, secret, account, { keep: keepHere })); });
const words = (v) => [].concat(v).map((x) => (x && x.name) || (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ');
function drawApp(p) {
  const who = p.invite.business, L = Node.live(p);
  show(
    el('h1', {}, who), said && el('div', { class: 'said', role: 'status' }, said),
    el('div', { class: 'card' }, p.shared ? `${who} can read this.` : 'Only you can read this.'),
    el('div', { class: 'foot' }, quiet('Open', async () => { location.href = `./use.html#a=${p.link}`; }), quiet(p.shared ? 'Stop sharing' : 'Share', () => settled((now) => Node.share(now, !now.shared)))),
    ...[...L].reverse().map((r) => el('div', { class: 'card' }, el('dl', {}, ...Object.entries(r.v).filter(([, v]) => v !== '' && v != null).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, words(v))])), quiet('Remove', () => settled((now) => Node.drop(now, r.id))))),
    el('div', { class: 'foot' },
      quiet('Download my data', async () => save(`${who} data.json`, JSON.stringify(L.map((r) => ({ table: r.t, at: new Date(r.at).toISOString(), ...r.v })), null, 2))),
      account.portals.length > 1 && quiet('All my pages', async () => { current = null; draw(); }),
      twice('Delete everything', 'Press again to delete', () => settled((now) => { Node.giveUp(account, now); current = null; })),
      quiet('Sign out', signOut)),
  );
}
async function signOut() {
  if (me?.how === 'key' && !me.saved) { said = 'Save your recovery key first.'; return draw(); }
  if (copyHere()) { try { await turn(() => Node.settle(relay, secret, account, { keep: keepHere })); } catch (e) { return fail(e); } }   // nothing that was not sent is lost by leaving
  clearInterval(timer); localStorage.removeItem(KEPT); localStorage.removeItem(COPY); me = null; account = null; signIn('');
}
async function destroy() {
  if (busy) return;
  busy = true;
  clearInterval(timer);
  try {
    account = (await Node.loadAccount(relay, secret)) || account;
    await Node.leave(relay, secret, account, portal());
    if (!account.portals.length) { await Node.destroy(relay, secret, account); localStorage.removeItem(KEPT); me = null; account = null; return show(el('h1', {}, 'Deleted')); }
    current = account.portals[0].id; view = null; watch();
  } catch (e) { fail(e); } finally { busy = false; }
}

let ticks = 0;
async function tick() {
  if (!account || busy) return;
  try {
    if (++ticks % 4 === 0) account = (await fetched()) || account;   // another of their devices may have written
    const p = portal();
    if (p && !p.app) { code = await Node.codeOf(account, p); view = await Node.readView(account, p); }
    said = said === 'The server did not answer.' ? '' : said;
  } catch (e) { said = e.message; }
  const now = JSON.stringify([account.v, current, view, code, said]);
  if (now !== seen && !busy) { seen = now; draw(); }
}
function watch() { clearInterval(timer); seen = ''; view = null; draw(); tick(); timer = setInterval(tick, 3000); }

async function start() {
  clearInterval(timer);
  const invite = location.hash.startsWith('#j=') ? P.readInvite(location.hash) : null;
  me = kept();
  if (me && !(await open(me))) me = null;
  if (invite && !(account && Node.portalOf(account, invite.id))) return invited(invite);
  if (account) { current = invite?.id || account.portals[0]?.id || null; return watch(); }
  return signIn('');
}
addEventListener('hashchange', () => start().catch((e) => show(el('div', { class: 'said' }, e.message || String(e)))));
start().catch((e) => show(el('div', { class: 'said' }, e.message || String(e))));
