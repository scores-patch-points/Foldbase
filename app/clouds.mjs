// clouds.mjs: the cloud accounts this Foldbase is kept in, as the small row of icons under the person's name (the owner, 30 Dec 2026: "show which cloud services we have
// connected ... with them changing color based on their sync state"). What each one says is the engine's own word on it (engine.mjs routeList, report) and nothing here guesses.
// Colour is never the only sign: one that needs the person has a mark on it, and every one says its state in words.

// drawn here, one colour, so that the state can be the colour
const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const KINDS = {
  gmail: ['Google', svg('<path d="M19.5 7.2A9 9 0 1 0 21 12h-8.5"/>')],
  gdrive: ['Google Drive', svg('<path d="M9 3.5h6L22 16l-3 5H5l-3-5z"/><path d="M9 3.5 15.5 16H22M15 3.5 5 21M2 16h13.5"/>')],
  outlook: ['Microsoft 365', svg('<path d="M4 4h7v7H4zM13.5 4h6.5v7h-6.5zM4 13.5h7V20H4zM13.5 13.5h6.5V20h-6.5z"/>')],
  jmap: ['Fastmail', svg('<path d="M3 6h18v12H3zM3.5 6.5 12 13l8.5-6.5"/>')],
  matrix: ['Matrix', svg('<path d="M7 3H4v18h3M17 3h3v18h-3M8.5 16V9.5M8.5 11.5c0-2.5 3.5-2.5 3.5 0V16M12 11.5c0-2.5 3.5-2.5 3.5 0V16"/>')],
  webdav: ['Web folder', svg('<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96 6 6 0 0 1 11.5 1.5A3.8 3.8 0 0 1 17.5 18.5z"/>')],
};
const kindOf = (uri) => { const k = String(uri).split(':')[0]; return Object.hasOwn(KINDS, k) ? k : ''; };

/** the state of one place. `ok`: true, false or null (not tried yet), as the engine has it; `out`: this device is signed out of it; `pending`: changes not yet sent anywhere */
export function stateOf({ ok = null, out = false, pending = 0 }) {
  if (out) return { tone: 'bad', say: 'Signed out' };
  if (ok === false) return { tone: 'warn', say: 'Not reached' };
  if (ok === null) return { tone: 'wait', say: 'Connecting' };
  return pending > 0 ? { tone: 'busy', say: 'Sending' } : { tone: 'ok', say: 'In sync' };
}
/** [{ uri, kind, name, tone, say }], one for each cloud account; relays and devices are not cloud accounts. `isOut(uri)`: what the page knows of a sign-in before the engine has tried it */
export function cloudsOf(routes, { pending = 0, isOut = () => false, mail = null, offer = false } = {}) {
  const list = (routes || []).filter((r) => kindOf(r.uri)).map((r) => { const kind = kindOf(r.uri); return { uri: r.uri, kind, name: KINDS[kind][0], ...stateOf({ ok: r.ok, out: !!r.signedOut || !!isOut(r.uri), pending }) }; });
  if (list.some((c) => c.kind === 'gmail')) return list;
  // a Gmail that is here for Mail and keeps no copy is not said to be in sync; and with no Google account at all, the way to one is where a person looks for it. `mail`: { out }, or null
  if (mail) list.unshift({ uri: 'mail', kind: 'gmail', name: 'Gmail', ...(mail.out ? { tone: 'bad', say: 'Signed out' } : { tone: 'ok', say: 'Mail connected' }) });
  else if (offer && !list.some((c) => c.kind === 'gdrive')) list.unshift({ uri: 'connect', kind: 'gmail', name: 'Google', tone: 'none', say: 'Not connected' });
  return list;
}
/** the row, or nothing where there is no cloud account */
export function cloudsHtml(list, esc) {
  if (!list.length) return '';
  return list.map((c) => { const words = esc(`${c.name}: ${c.say}`); return `<button class="cloud ${c.tone}" data-uri="${esc(c.uri)}" title="${words}" aria-label="${words}" onclick="cloudTap(this.dataset.uri)">${KINDS[c.kind][1]}${c.tone === 'bad' || c.tone === 'warn' ? '<i aria-hidden="true">!</i>' : ''}</button>`; }).join('');
}
