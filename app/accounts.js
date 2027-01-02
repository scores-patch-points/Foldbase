// accounts.js: one account's data is not another's. Each space already has its own encrypted store. Everything ELSE the app keeps in the browser is
// given a place per account here, before any other script runs:
//   settings, nicknames, saved passwords  encrypted under a key kept INSIDE the account's own store, so they can only be read once it is unlocked
//   sign-in tokens (sessionStorage)       kept in memory only, never written
//   extra databases (videos, editors)     named per account; NOT encrypted yet
// What is about the DEVICE and not about an account stays shared: which accounts exist, the theme, the menu.
// A LOCKED account is walled off by encryption. Accounts that are unlocked at the same time are only separated by the app's own code, because they share
// one web address and their keys are in memory.
(function () {
  // kept in the Mac's vault (desktop/vault/): this window's storage is memory only, and each setting written is written there as well. A page framed in it uses the same one
  const keep = (() => { try { return window.foldbaseKeep || (window.top !== window && window.top.EODB_KEEP) || null; } catch (e) { return null; } })();
  if (keep) window.EODB_KEEP = { ask: (...a) => keep.ask(...a), set: (...a) => keep.set(...a), account: () => prefix() };
  const both = (under) => ({ getItem: (k) => under.getItem(k), setItem: (k, v) => { under.setItem(k, v); keep.set(String(k), String(v)); }, removeItem: (k) => { under.removeItem(k); keep.set(String(k), null); }, key: (i) => under.key(i), get length() { return under.length; } });
  const real = { local: keep ? both(window.localStorage) : window.localStorage, session: window.sessionStorage, idb: window.indexedDB };
  const DEVICE = new Set(['eodb-space', 'eodb-spaces', 'eodb-space-tags', 'eodb-joined', 'eodb-drop', 'eodb-first', 'eodb-labels', 'eodb-theme', 'eodb-lock', 'eodb-ask', 'eodb-askpw', 'eodb-private', 'eodb-level', 'eodb-menu', 'eodb-section-order', 'eodb-section-shut', 'eodb-nlgd', 'foldbase-device-account', 'foldbase-account-approve', 'eodb-portable-space', 'eodb-signin-answer', 'eodb-bring', 'eodb-theirs', 'foldbase-pool', 'eodb-brought', 'eodb-space-roots', 'eodb-space-account', 'eodb-google-start', 'eodb-google-token', 'eodb-link-key', 'eodb-hold', 'eodb-hold-gb', 'eodb-hold-key', 'eodb-hold-told', 'eodb-others-on', 'eodb-hold-people', 'eodb-hold-near', 'eodb-hold-mark', 'eodb-hold-salts', 'eodb-people-on']);   // eodb-nlgd: the "no lifeguard on duty" strip someone closed. What a browser lacks is about the device, and it is read before any account opens.
  const framed = new URLSearchParams(location.search).get('framed');
  const list = () => { try { return JSON.parse(real.local.getItem('eodb-spaces') || '[]'); } catch (e) { return []; } };
  const account = () => window.__SPACE || framed || real.session.getItem('eodb-space') || real.local.getItem('eodb-space') || list()[0] || 'Work';
  if (real.local.getItem('eodb-first') === null) real.local.setItem('eodb-first', list()[0] || real.local.getItem('eodb-space') || 'Work');
  const first = () => real.local.getItem('eodb-first');

  /* each space has an address of its own on this device: #s=<tag>. The tag is made up here and says nothing: no name, no key, nothing that means anything on another device, and a browser never sends the part after # to a server. */
  const tags = () => { try { const t = JSON.parse(real.local.getItem('eodb-space-tags') || '{}'); return t && typeof t === 'object' ? t : {}; } catch (e) { return {}; } };
  const LINK_PARTS = ['s', 'join', 'beside', 'via', 'p', 'pjoin'];
  window.EODB_AT = {
    tagOf(name) {
      const t = tags(), had = Object.keys(t).find((k) => t[k] === name); if (had) return had;
      let k; do { k = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b & 31]).join(''); } while (t[k]);
      t[k] = name; real.local.setItem('eodb-space-tags', JSON.stringify(t)); return k;
    },
    nameOf(tag) { const t = tags(); return Object.prototype.hasOwnProperty.call(t, tag) && typeof t[tag] === 'string' ? t[tag] : null; },
    /** the address bar says which space this is, and nothing of the link that led here. An address that says something else (a document, a note) is left alone */
    show(name) {
      if (framed || !name) return;
      const parts = [...new URLSearchParams(String(location.hash || '').slice(1)).keys()]; if (!parts.every((p) => p === 'at' || LINK_PARTS.includes(p))) return;
      const at = new URLSearchParams(String(location.hash || '').slice(1)).get('at');   // which page of the space (index.html): it stays
      const want = '#s=' + this.tagOf(name) + (/^[a-z]+(\/[a-z]+)?$/.test(at || '') ? '&at=' + at : '');   // regex-ok: a page's address
      if (location.hash !== want) history.replaceState(history.state, '', location.pathname + location.search + want);
    },
  };
  if (!framed) { const at = new URLSearchParams(String(location.hash || '').slice(1)).get('s'), named = at && window.EODB_AT.nameOf(at); if (named) real.session.setItem('eodb-space', named); }   // an address that names a space opens that space
  const shared = (k) => DEVICE.has(k) || ['eodb-own-root:', 'eodb-google-open:', 'eodb-passkey:', 'eodb-seal:', 'eodb-locked:', 'eodb-askpw:', 'eodb-lock:', 'eodb-ask:', 'eodb-portable-link:'].some((p) => k.startsWith(p));   // 'eodb-own-root' and 'eodb-google-open' are written while ANOTHER Foldbase is still open, about the one this device goes to next. the lock switches are read before an account is unlocked, so each account's are named here, not sealed. The bare eodb-askpw, eodb-lock and eodb-ask are what an older version set for all of them: they hold until an account sets its own
  const prefix = () => (account() === first() ? '' : `acct:${account()}:`);
  const name = (k) => (shared(String(k)) ? String(k) : prefix() + k);

  // listing covers both sides: the device's shared keys underneath first, then this account's own keys.
  const listed = (under, mine) => {
    const out = [];
    try {
      for (let i = 0; i < under.length; i++) {
        const k = under.key(i);
        if (k !== null && k !== undefined && shared(String(k)) && !out.includes(String(k))) out.push(String(k));
      }
    } catch (e) { /* a store that will not list still answers directly */ }
    for (const k of mine.keys()) if (!out.includes(k)) out.push(k);
    return out;
  };

  // device things go to the browser as they are
  const passthrough = (under, mine) => ({
    getItem: (k) => (shared(String(k)) ? under.getItem(String(k)) : mine.get(String(k))),
    setItem: (k, v) => (shared(String(k)) ? under.setItem(String(k), v) : mine.set(String(k), String(v))),
    removeItem: (k) => (shared(String(k)) ? under.removeItem(String(k)) : mine.del(String(k))),
    clear: () => { for (const k of mine.keys()) mine.del(k); },
    key: (i) => { const ks = listed(under, mine); return Number.isInteger(i) && i >= 0 && i < ks.length ? ks[i] : null; },
    get length() { return listed(under, mine).length; },
  });

  /* ---- the account's vault: plain in memory once open, ciphertext on disk ---- */
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = (b) => { let s = ''; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const sealedName = (k) => `vault:${account()}:${k}`;
  const bound = (k) => enc.encode(`${account()}\u0000${k}`);
  const memory = new Map(), removed = new Set();
  /* Logins to other services (app/logins.mjs, eodb-conn:*) are sealed with the account like the rest. An older version kept them in the clear, one set for every account here. Nobody can say whose they are, so each
     account that was here takes a copy when it is next unlocked, and the clear ones go once all have (or are removed). An account made later is never given them. */
  const DUE = 'eodb-conn-due', loginKeys = () => { const out = []; for (let i = 0; i < real.local.length; i++) { const k = real.local.key(i); if (k.startsWith('eodb-conn:')) out.push(k); } return out; };
  const isLogin = (k) => k.startsWith('eodb-conn:');
  const due = () => { try { const d = JSON.parse(real.local.getItem(DUE)); if (Array.isArray(d)) return d; } catch (e) { /* none yet */ } return list().length ? list() : [account()]; };
  if (loginKeys().length && real.local.getItem(DUE) === null) try { real.local.setItem(DUE, JSON.stringify(due())); } catch (e) { /* asked again next time */ }   // who was here is settled before anyone can make another
  const clearLogin = (k) => (isLogin(k) && !['eodb-conn:oauth', 'eodb-conn:callback'].includes(k) && due().includes(account()) ? real.local.getItem(k) : null);
  const loginsDone = (space) => {
    const old = loginKeys(); if (!old.length) return;
    const left = due().filter((n) => n !== space && list().includes(n));
    if (left.length) real.local.setItem(DUE, JSON.stringify(left)); else for (const k of [...old, DUE]) real.local.removeItem(k);
  };
  let key = null, writing = Promise.resolve();
  const plainKeys = () => { const p = prefix(), out = []; for (let i = 0; i < real.local.length; i++) { const k = real.local.key(i); if (p ? k.startsWith(p) : !k.startsWith('acct:') && !k.startsWith('vault:')) { const bare = k.slice(p.length); if (!shared(bare) && bare !== DUE && !isLogin(bare)) out.push(bare); } } return [...out, ...loginKeys().filter((k) => clearLogin(k) !== null)]; };
  const write = (k) => { writing = writing.then(async () => {
    if (!memory.has(k)) return;
    const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(k) }, key, enc.encode(memory.get(k))));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
    if (memory.has(k)) { real.local.setItem(sealedName(k), b64(out)); if (!isLogin(k)) real.local.removeItem(prefix() + k); }   // the plain copy goes only once the sealed one is saved
  }).catch(() => {}); };
  const vault = {
    // before the account is unlocked there is only what was set in memory, and anything an older version left in the clear
    get: (k) => (memory.has(k) ? memory.get(k) : removed.has(k) ? null : isLogin(k) ? clearLogin(k) : real.local.getItem(prefix() + k)),
    set: (k, v) => { removed.delete(k); memory.set(k, v); if (key) write(k); },
    del: (k) => { removed.add(k); memory.delete(k); real.local.removeItem(sealedName(k)); if (!isLogin(k)) real.local.removeItem(prefix() + k); },
    keys: () => [...new Set([...memory.keys(), ...plainKeys()])].filter((k) => !removed.has(k)),
  };
  window.EODB_VAULT = {
    /** called once the account is unlocked, with the 32 bytes its own store holds */
    async open(bytes) {
      key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
      const p = `vault:${account()}:`, names = [];
      for (let i = 0; i < real.local.length; i++) { const k = real.local.key(i); if (k.startsWith(p)) names.push(k.slice(p.length)); }
      for (const k of names) {
        if (memory.has(k)) continue;
        try { const raw = unb64(real.local.getItem(p + k)); memory.set(k, dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: bound(k) }, key, raw.slice(12)))); } catch (e) { /* sealed under another key: left unread */ }
      }
      for (const k of plainKeys()) if (!memory.has(k) && !removed.has(k)) memory.set(k, vault.get(k));
      for (const k of memory.keys()) write(k);
      await writing;
      if (loginKeys().every((k) => removed.has(k) || clearLogin(k) === null || real.local.getItem(sealedName(k)) !== null)) loginsDone(account());
    },
    settled: () => writing,
  };
  const tokens = new Map();
  const session = { get: (k) => (tokens.has(k) ? tokens.get(k) : null), set: (k, v) => tokens.set(k, v), del: (k) => tokens.delete(k), keys: () => [...tokens.keys()] };

  // the spaces' own stores are already named by space
  const dbName = (n) => (/^eodb-((log|blobs|nearby|others)-|holding)/.test(n) ? n : prefix() + n);   // regex-ok: database name
  const idb = real.idb && {
    open: (n, v) => (v === undefined ? real.idb.open(dbName(n)) : real.idb.open(dbName(n), v)),
    deleteDatabase: (n) => real.idb.deleteDatabase(dbName(n)),
    cmp: (a, b) => real.idb.cmp(a, b),
    databases: () => real.idb.databases(),
  };
  const replace = (key, value) => Object.defineProperty(window, key, { configurable: true, get: () => value });
  replace('localStorage', passthrough(real.local, vault));
  replace('sessionStorage', passthrough(real.session, session));
  if (idb) replace('indexedDB', idb);

  /** removing an account takes its settings, its extra databases and its name with it */
  window.EODB_PURGE = async function (space) {
    const own = space === first(), p = `acct:${space}:`, longer = list().filter((n) => n !== space && n.startsWith(`${space}:`));   // "Work:x" is not a part of "Work"
    const mine = (k, head) => k.startsWith(`${head}${space}:`) && !longer.some((n) => k.startsWith(`${head}${n}:`));
    for (const under of [real.local, real.session]) {
      const keys = []; for (let i = 0; i < under.length; i++) keys.push(under.key(i));
      for (const k of keys) if (mine(k, 'vault:') || ['seal', 'locked', 'askpw', 'lock', 'ask', 'portable-link'].some((x) => k === `eodb-${x}:${space}`) || (own ? !k.startsWith('acct:') && !k.startsWith('vault:') && !shared(k) && !isLogin(k) && k !== DUE : mine(k, 'acct:'))) under.removeItem(k);
    }
    loginsDone(space);
    const names = (k, gone) => { try { const m = JSON.parse(real.local.getItem(k)); if (!m || typeof m !== 'object') return; for (const x of Object.keys(m)) if (gone(m[x], x, m)) delete m[x]; real.local.setItem(k, JSON.stringify(m)); } catch (e) { /* nothing kept there */ } };
    names('eodb-labels', (_, x) => x === space); names('eodb-space-tags', (v) => v === space); names('eodb-others-on', (_, x) => x === space);
    names('eodb-joined', (v) => v && v.name === space); names('eodb-joined', (v, x, m) => x.startsWith('code:') && !(v && m[v.net]));   // and the codes that led to it
    for (const k of ['foldbase-device-account', 'eodb-portable-space']) if (real.local.getItem(k) === space) real.local.removeItem(k);
    const known = real.idb.databases ? (await real.idb.databases()).map((d) => d.name) : [];
    for (const n of known) if (own ? !n.startsWith('acct:') && !/^(eodb|pharos)/.test(n) : mine(n, 'acct:')) real.idb.deleteDatabase(n);   // regex-ok: database name
    if (own) real.local.setItem('eodb-first', '');   // no later account inherits the plain names
  };
})();
