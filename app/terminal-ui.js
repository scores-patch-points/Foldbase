// terminal-ui.js: a terminal on this computer, or on another of the person's own from any of their devices, a phone too. Which computer (openTerminals), the keys a phone has not got (termKeys), and the commands that install
// things (term-commands.mjs). The screen itself is openTerminal in index.html; the line is remote-term.mjs, and the far computer asks for its own login.
// A COMMAND PRESSED IS TYPED AND NOT RUN: the person reads it and presses Enter.
// A classic script: it uses the page's helpers (esc, ic, askFor, closeM, ENGINE, TERM_UI).
'use strict';
const TERM_BACK_MS = 30 * 60_000;   // typed gap: hand-set, as long as the computer waits (remote-end.mjs KEEP)
const termSaid = (pub) => { try { return JSON.parse(localStorage.getItem('eodb-term:' + pub)) || {}; } catch (e) { return {}; } };
/** the user name there, for next time, and the mark that leads back to a login whose page the phone shut. On this device only; the password is kept nowhere */
const termKeep = (far, mark) => { TERM_UI.far = far.line.home; try { localStorage.setItem('eodb-term:' + far.line.home, JSON.stringify({ user: far.user, mark, at: Date.now() })); } catch (e) { /* asked again next time */ } };
const termForget = (pub) => { const { user } = termSaid(pub); if (user) localStorage.setItem('eodb-term:' + pub, JSON.stringify({ user })); };
const termOpenThere = (pub) => { const s = termSaid(pub); return s.user && s.mark && Date.now() - s.at < TERM_BACK_MS ? s : null; };
setInterval(() => { if (TERM_UI.far && TERM_UI.term && !TERM_UI.term.closed) termKeep({ user: TERM_UI.term.user, line: { home: TERM_UI.far } }, TERM_UI.term.mark); }, 60_000);

/** the person's other computers and devices: [{ pub, name }] */
function termComputers() { const E = acctEngine(); if (!E) return []; try { return EODB_ACCOUNT.devices(E).filter((d) => !d.self && d.status === 'active' && !d.recovery).map((d) => ({ pub: d.pub, name: d.name || EODB_NETUI.COPY.account.unnamed })); } catch (e) { return []; } }
async function termLine(pub) {
  const E = acctEngine(), [hops, { RELAYS }] = await Promise.all([import('./browse-hops.mjs'), import('./relays.mjs')]), st = E && EODB_ACCOUNT.stateOf(E), relay = RELAYS.find((r) => r.only === 'first'); if (!st || !relay) return null;
  return { relay: relay.at, acct: st.acct, home: pub, me: E.devicePub, sign: (t) => E.signStatement(t), own: () => { try { return hops.ownDevices(EODB_ACCOUNT.devices(E)); } catch (e) { return []; } } };
}
async function termTo(pub) {
  const d = termComputers().find((x) => x.pub === pub); if (!d) return; const was = termOpenThere(pub);
  const user = was ? was.user : await askFor(EODB_NETUI.COPY.account.controlAsk(d.name), termSaid(pub).user || ''); if (!user || !user.trim()) return;
  const line = await termLine(pub); if (line) return openTerminal({ name: d.name, line, user: user.trim(), ...(was ? { mark: was.mark } : {}) });
}
const termHere = async () => { try { const c = termCfg(); return !(await new window.TermUI.Terminal({ url: c.url, key: c.key }).status()).error; } catch (e) { return false; } };
/** which computer. `offer`: { name, cmd }, a command to have ready there */
async function openTerminals(offer) {
  TERM_UI.offer = offer && offer.cmd ? offer : null; const far = termComputers(), o = document.createElement('div'); o.className = 'whover';
  const row = (at, name, small) => '<button class="srow" data-at="' + esc(at) + '">' + ic('code') + '<span class="u-grow">' + esc(name) + (small ? '<small class="note" style="display:block">' + esc(small) + '</small>' : '') + '</span></button>';
  o.innerHTML = '<div class="sheet where" role="dialog" aria-modal="true" aria-label="Terminal"><h2>Terminal</h2><div data-here></div>' + far.map((d) => row(d.pub, d.name, termOpenThere(d.pub) ? 'Still open' : '')).join('') +
    (far.length ? '' : '<p class="note" data-none>No other computer of yours is linked.</p>') +
    '<details class="setmore"><summary>Let a computer in</summary><p class="note">At that computer, once. With the Foldbase app: its icon near the clock, Let my devices control this computer, By a terminal in Foldbase. Without it, run Foldbase there with --remote, then <code>node app/remote.mjs on term</code>.</p><p class="note">Its SSH server must be on. On a Mac: System Settings, General, Sharing, Remote Login.</p></details>' +
    '<div class="whbtns">' + (far.length ? '' : '<button class="b" data-link>Link a computer</button>') + '<button class="b" data-no>Cancel</button></div></div>';
  const done = () => { removeEventListener('keydown', key, true); o.remove(); }, key = (e) => { if (e.key === 'Escape' && document.body.lastElementChild === o) { e.stopPropagation(); done(); } };
  o.onclick = (e) => {
    if (e.target === o || e.target.closest('[data-no]')) return done(); if (e.target.closest('[data-link]')) { done(); U.setsec = 'devices'; return goSection('profile'); }
    const b = e.target.closest('[data-at]'); if (!b) return; done(); if (b.dataset.at === 'here') openTerminal(); else termTo(b.dataset.at);
  };
  addEventListener('keydown', key, true); document.body.appendChild(o); (o.querySelector('[data-at]') || o.querySelector('[data-no]')).focus();
  if (await termHere() && o.isConnected) o.querySelector('[data-here]').innerHTML = row('here', 'This computer', 'Where this Foldbase runs');
}

// ---- keys ----------------------------------------------------------------------------------------------------------------------
const TERM_KEYS = [['Esc', 'Escape'], ['Tab', 'Tab'], ['Ctrl', 'ctrl'], ['\u2191', 'ArrowUp', 'Up'], ['\u2193', 'ArrowDown', 'Down'], ['\u2190', 'ArrowLeft', 'Left'], ['\u2192', 'ArrowRight', 'Right'], ['^C', 'stop', 'Stop (Ctrl-C)'], ['|', '|'], ['/', '/'], ['-', '-'], ['~', '~'], ['Paste', 'paste'], ['Enter', 'Enter']];
/** the row under the screen. A press keeps the keyboard as it is, up or down */
const termKeys = () => '<div class="tkeys" role="toolbar" aria-label="Keys" onpointerdown="event.preventDefault()"><button class="b p" onclick="termCommandsOpen()">Commands</button>' + TERM_KEYS.map(([w, k, say]) => '<button class="b" data-k="' + esc(k) + '"' + (say ? ' aria-label="' + say + '"' : '') + (k === 'ctrl' ? ' aria-pressed="false"' : '') + ' onclick="termPress(this.dataset.k)">' + esc(w) + '</button>').join('') + '</div>';
function termCtrlSet(on) { TERM_UI.ctrl = on; const b = document.querySelector('.tkeys [data-k="ctrl"]'); if (b) { b.setAttribute('aria-pressed', on); b.classList.toggle('p', on); } }
/** the next letter after Ctrl was pressed on the row goes as Ctrl and that letter -> true when it was taken */
function termCtrl(v) { if (!TERM_UI.ctrl || typeof v !== 'string' || v.length !== 1) return false; termCtrlSet(false); return !!TERM_UI.term && TERM_UI.term.key({ key: v, ctrlKey: true }); }
async function termPress(k) {
  const t = TERM_UI.term; if (!t || t.closed) return;
  if (k === 'ctrl') { termCtrlSet(!TERM_UI.ctrl); return document.getElementById('tinput').focus({ preventScroll: true }); }
  if (k === 'stop') return t.key({ key: 'c', ctrlKey: true });
  if (k === 'paste') { let text = ''; try { text = await navigator.clipboard.readText(); } catch (e) { text = await askFor('Paste it here', '') || ''; } if (text) t.paste(text); return; }
  if (!termCtrl(k)) t.key({ key: k });
}

// ---- commands ------------------------------------------------------------------------------------------------------------------
async function termCommandsOpen() {
  const M = await window.termCommands(), offer = TERM_UI.offer, groups = [...(offer ? [{ group: 'Yours', list: [{ name: offer.name, note: 'Fill in the words in capitals', cmd: M.oneLine(offer.cmd) }] }] : []), ...M.commands()], all = groups.flatMap((g) => g.list);
  const o = document.createElement('div'); o.className = 'whover'; let n = 0;
  o.innerHTML = '<div class="sheet where" role="dialog" aria-modal="true" aria-label="Commands"><h2>Commands</h2><p class="note">Press one to type it. Nothing runs until you press Enter.</p>' +
    groups.map((g) => '<div class="gt">' + esc(g.group.toUpperCase()) + '</div>' + g.list.map((c) => '<button class="srow" data-cmd="' + (n++) + '"><span class="u-grow">' + esc(c.name) + '<small class="note" style="display:block">' + esc(c.note) + '</small></span></button>').join('')).join('') + '<div class="whbtns"><button class="b" data-no>Cancel</button></div></div>';
  const done = () => { removeEventListener('keydown', key, true); o.remove(); document.getElementById('tinput')?.focus({ preventScroll: true }); }, key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(); } };
  o.onclick = (e) => { if (e.target === o || e.target.closest('[data-no]')) return done(); const b = e.target.closest('[data-cmd]'); if (!b) return; done(); TERM_UI.term?.paste(all[Number(b.dataset.cmd)].cmd); };
  addEventListener('keydown', key, true); document.body.appendChild(o); o.querySelector('[data-cmd]').focus();
}
