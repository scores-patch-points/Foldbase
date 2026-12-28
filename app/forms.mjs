// forms.mjs: a table's public form. The form is a SurveyJS definition (vendor/forms) kept as an entry in the space; publishing builds ONE self-contained
// page and puts it on a private inbox (app/inbox/server.mjs), or form.html reads it from Matrix (forms-matrix.mjs). A visitor's answers are encrypted in their browser to the
// form's public key before they leave, so the server holds ciphertext only. Collecting opens them with the private key (kept in the space) and turns
// each into a row. A reply is a stranger's input: only the questions the form declares are read, and no reply can change the table's shape.

const te = new TextEncoder(), td = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;
const hexOf = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
export const randomHex = (n) => hexOf(globalThis.crypto.getRandomValues(new Uint8Array(n)));

/* ---- the form made from a table ---- */
// field types a stranger cannot fill: computed ones, links into the owner's own data, people of the space
const NOT_ASKED = new Set(['formula', 'auto', 'created', 'modified', 'lookup', 'rollup', 'link', 'who', 'uuid']);
export const QUESTION_TYPES = [
  ['text', 'Short answer'], ['comment', 'Long answer'], ['text:number', 'Number'], ['text:email', 'Email'], ['text:tel', 'Phone'], ['text:url', 'Web address'],
  ['text:date', 'Date'], ['text:datetime-local', 'Date and time'], ['dropdown', 'Dropdown'], ['radiogroup', 'Pick one'], ['checkbox', 'Pick several'],
  ['tagbox', 'Tags'], ['boolean', 'Yes or no'], ['rating', 'Rating'], ['ranking', 'Put in order'], ['file', 'File upload'], ['signaturepad', 'Signature'],
];
export const HAS_CHOICES = new Set(['dropdown', 'radiogroup', 'checkbox', 'tagbox', 'ranking']);
export const typeOf = (el) => (el.type === 'text' && el.inputType ? `text:${el.inputType}` : el.type);
export function setType(el, v) {
  const [type, inputType] = v.split(':');
  el.type = type;
  if (inputType) el.inputType = inputType; else delete el.inputType;
  if (HAS_CHOICES.has(type) && !el.choices) el.choices = ['Option 1', 'Option 2'];
  if (!HAS_CHOICES.has(type)) delete el.choices;
  if (type === 'file') { el.storeDataAsText = true; el.maxSize = el.maxSize || 3 * 1024 * 1024; }
  return el;
}
const FOR_FIELD = { longtext: 'comment', number: 'text:number', currency: 'text:number', percent: 'text:number', duration: 'text', rating: 'rating', checkbox: 'boolean', single: 'dropdown', multi: 'checkbox', date: 'text:date', datetime: 'text:datetime-local', email: 'text:email', phone: 'text:tel', url: 'text:url', attach: 'file' };

/** a question for a field; its name is the field's id, so renaming the field never breaks the form */
export function questionFor(field, rows = []) {
  const el = setType({ name: field.id, title: field.n }, FOR_FIELD[field.t] || 'text');
  if (field.t === 'single' || field.t === 'multi') {
    const seen = [...new Set(rows.flatMap((r) => String(r.v[field.id] ?? '').split(field.t === 'multi' ? ', ' : '\u0000')).filter(Boolean))].slice(0, 100);
    if (seen.length) el.choices = seen;
  }
  return el;
}
export const askable = (field) => !NOT_ASKED.has(field.t) && field.n !== SUBMITTED;
export function defaultForm(table) {
  return {
    def: { title: table.name, showQuestionNumbers: false, completeText: 'Send', completedHtml: '<h3>Thank you. Your answer was sent.</h3>', pages: [{ name: 'page1', elements: table.f.filter(askable).map((f) => questionFor(f, table.r)) }] },
    look: { accent: '#2f6f62', background: '#f4f4f1', card: '#ffffff', text: '#1d1d1b', radius: 8, font: 'system-ui, sans-serif', css: '' },
    map: {},
  };
}

/** every question in a definition, in order, including those inside panels (but not the inner columns of matrices and repeating panels) */
export function questions(def) {
  const out = [];
  const walk = (els) => { for (const el of els || []) { if (!el || typeof el !== 'object') continue; if (el.type === 'panel') walk(el.elements); else if (el.name && el.type !== 'html' && el.type !== 'image') out.push(el); } };
  if (def && Array.isArray(def.pages)) for (const p of def.pages) walk(p.elements); else walk(def && def.elements);
  return out;
}

/* ---- whose form it is ---- */
// Every member of a space can write every kind of entry, a form's definition included. So what is published, and what answers are opened and filed with, is the definition one of the owner's
// devices wrote (`who` is the engine's owner(), as for a website: publish-site.mjs). What anybody else wrote is a suggestion.
const parseConf = (json) => { try { const c = JSON.parse(json); return c && c.def && c.look ? c : null; } catch { return null; } };
/**
 * A space's forms from its entries: Map(form id -> { id, tb, owned, conf, json, theirs }), in the order they were made.
 *   owned       one of the owner's devices wrote a definition of it, and `conf` and `json` are the newest of those. A form none of them ever wrote has the newest there is: enough to collect what it was sent.
 *   theirs      { conf, json } that somebody else wrote after the owner's, or null
 * Only the owner's undo takes back a definition of the owner's. A form anybody deleted is not listed.
 */
export function foldForms(entries, { owns } = {}) {
  if (typeof owns !== 'function') throw new TypeError('whose forms these are is not known: pass what the space\'s owner() returns');
  const undone = new Set(), dead = new Set(), takes = (e) => e.body && (e.op === 'tomb+' || (e.op === 'retract' && !undone.has(e.id)));
  for (let i = entries.length - 1; i >= 0; i--) if (takes(entries[i]) && owns(entries[i])) undone.add(entries[i].body.of);
  for (const e of entries) if (takes(e)) dead.add(e.body.of);
  const seen = new Map();
  for (const e of entries) {
    const b = e.body;
    if (!b || (e.op !== 'form+' && e.op !== 'form=') || typeof b.id !== 'string') continue;
    if (e.op === 'form+' && !dead.has(e.id) && !seen.has(b.id)) seen.set(b.id, { id: b.id, tb: b.tb, mine: null, last: null, theirs: null });
    const f = seen.get(b.id), conf = f && parseConf(b.json);
    if (!conf) continue;
    const mine = owns(e);
    if ((mine ? undone : dead).has(e.id)) continue;
    const v = { tb: b.tb, conf, json: b.json };
    f.last = v;
    if (mine) { f.mine = v; f.theirs = null; } else f.theirs = v;
  }
  const out = new Map();
  for (const f of seen.values()) {
    const v = f.mine || f.last; if (!v) continue;
    out.set(f.id, { id: f.id, tb: f.mine ? f.mine.tb : f.tb, owned: !!f.mine, conf: v.conf, json: v.json, theirs: f.mine && f.theirs ? { conf: f.theirs.conf, json: f.theirs.json } : null });
  }
  return out;
}
/** the form of a table: the owner's newest, or, where the owner has none, the newest of anybody's. null if it has no form. */
export function formFor(entries, tb, who) {
  const all = [...foldForms(entries, who).values()].filter((f) => f.tb === tb);
  return all.findLast((f) => f.owned) || all.at(-1) || null;
}

/* ---- sealing: only the holder of the form's private key can read a reply ----
   X-Wing (X25519 + ML-KEM-768), the same hybrid the device keys use (keys/con-figure/pq-wrap.mjs), so a recorded reply is not opened by a quantum computer later. The key is a plain string, "xw1." and 1216 bytes of hex;
   the private half is the 32-byte X-Wing secret in hex. Until 2026-12-22 this was a P-256 key agreement (PQ-FOLD-2026-12-22.md, F3): that is deleted, not kept for reading, because nothing had been published. */
import * as KEMS from './vendor/pharos/vendor/noble-pq/hybrid.js';
const XWING = KEMS.ml_kem768_x25519, kHex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join(''), kBytes = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));   // regex-ok: hex digits
const KEY = /^xw1\.[0-9a-f]{2432}$/, SECRET = /^[0-9a-f]{64}$/;   // regex-ok: key formats
export async function newInboxKey() { const k = XWING.keygen(); return { pub: 'xw1.' + kHex(k.publicKey), priv: kHex(k.secretKey) }; }
// sealReply runs in the visitor's browser too: its source is written into the page, so it uses nothing from this module. The key-exchange code is therefore passed in (`kem`, as a module) or, in a standalone page, found
// where the page put it (globalThis.FoldbaseKem, written into the page by buildPage from `lib.kem`). With none, it refuses by name and sends nothing: it never falls back to anything weaker.
// What is sealed is first padded up to a standard size, so the size seen outside says little about what is inside.
export async function sealReply(pub, formId, value, kem = null) {
  if (typeof pub !== 'string' || !/^xw1\.[0-9a-f]{2432}$/.test(pub)) throw Object.assign(new Error('A form\u2019s key is a hybrid key: "xw1." and hex.'), { code: 'BAD_KEY' });   // regex-ok: key format
  const mod = kem || globalThis.FoldbaseKem;
  if (!mod || !mod.ml_kem768_x25519) throw Object.assign(new Error('The key-exchange code could not be loaded, so nothing was sent.'), { code: 'NO_KEM' });
  const S = globalThis.crypto.subtle, enc = new TextEncoder(), X = mod.ml_kem768_x25519;
  const { cipherText, sharedSecret } = X.encapsulate(Uint8Array.from(pub.slice(4).match(/../g), (x) => parseInt(x, 16)));   // regex-ok: hex digits
  const material = await S.importKey('raw', sharedSecret, 'HKDF', false, ['deriveKey']), label = enc.encode('foldbase-form/2|' + formId);
  const key = await S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: label }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']), iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const length = enc.encode(JSON.stringify({ ...value, _pad: '' })).length, size = [4096, 16384, 65536, 262144, 1048576, 4194304].find((n) => n >= length) || Math.ceil(length / 4194304) * 4194304;
  const ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv, additionalData: label }, key, enc.encode(JSON.stringify({ ...value, _pad: 'x'.repeat(size - length) }))));
  const out = new Uint8Array(1 + cipherText.length + 12 + ct.length); out[0] = 2; out.set(cipherText, 1); out.set(iv, 1 + cipherText.length); out.set(ct, 13 + cipherText.length);
  return out;
}
/** sealReply with the key-exchange code this module already holds: for everything that is not a standalone page (the app's own form page, the inbox worker, the portals) */
export const sealWith = (pub, formId, value) => sealReply(pub, formId, value, KEMS);
/** the standard sizes a reply is padded up to (the same list sealReply holds inside itself, since its source is written into a page), and what sealing adds to them: a version byte, the KEM ciphertext, the iv and the tag. The inbox's size bands are made from these; test/forms-pq.test.mjs fails if they drift from what sealReply writes. */
export const PAD_SIZES = [4096, 16384, 65536, 262144, 1048576, 4194304];
export const SEALED_OVERHEAD = 1 + 1120 + 12 + 16;
/** what was sealed, or null if it was not sealed to this key for this id (junk anyone can post) */
export async function openSealed(privHex, formId, bytes) {
  try {
    const CT = 1120;
    if (typeof privHex !== 'string' || !SECRET.test(privHex) || !(bytes instanceof Uint8Array) || bytes[0] !== 2 || bytes.length < 1 + CT + 12 + 16) return null;
    const shared = XWING.decapsulate(bytes.slice(1, 1 + CT), kBytes(privHex)), material = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']), label = te.encode(`foldbase-form/2|${formId}`);
    const key = await subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: label }, material, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const value = JSON.parse(td.decode(await subtle().decrypt({ name: 'AES-GCM', iv: bytes.slice(1 + CT, 13 + CT), additionalData: label }, key, bytes.slice(13 + CT))));
    if (!value || typeof value !== 'object') return null;
    delete value._pad;
    return value;
  } catch { return null; }
}
export async function openReply(privJwk, formId, bytes) {
  const value = await openSealed(privJwk, formId, bytes);
  return value && value.answers && typeof value.answers === 'object' ? value : null;
}

/* ---- the page ---- */
export function themeOf(look) {
  const a = look.accent, r = `${Number(look.radius) || 0}px`;
  return { cssVariables: {
    '--sjs2-color-project-brand-600': a, '--sjs2-color-bg-brand-primary': a, '--sjs2-color-fg-brand-primary': a, '--sjs2-color-border-brand-primary': a,
    '--sjs2-color-bg-brand-primary-dim': `color-mix(in srgb, ${a} 85%, black)`, '--sjs2-color-bg-brand-secondary': `color-mix(in srgb, ${a} 12%, ${look.card})`, '--sjs2-color-bg-brand-tertiary': `color-mix(in srgb, ${a} 8%, ${look.card})`,
    '--sjs2-color-utility-body': look.background, '--sjs2-color-utility-surface-survey': look.background, '--sjs2-color-bg-basic-primary': look.card,
    '--sjs2-color-fg-basic-primary': look.text, '--sjs2-color-component-question-default-title': look.text, '--sjs2-color-component-page-default-title': look.text,
    '--sjs2-typography-font-family-text': look.font, '--sjs2-typography-font-family-component-question-title': look.font, '--sjs2-typography-font-family-component-page-title': look.font,
    '--sjs2-typography-font-family-component-input-content': look.font, '--sjs2-typography-font-family-component-label-content': look.font,
    '--sjs2-radius-component-formbox': r, '--sjs2-radius-component-panel': r, '--sjs2-radius-form': r, '--sjs2-radius-form-item': r, '--sjs2-radius-component-action': r,
  } };
}

// the page's own script (written into a self-contained page from its source, and imported by form.html): draw the form, and on Send encrypt the
// answers and hand the sealed bytes to `deliver` (without one, they are posted to cfg.submit)
export function runForm(cfg, seal, deliver) {
  const survey = new window.Survey.Model(cfg.def), note = document.getElementById('note');
  survey.applyTheme(cfg.theme);
  let sent = false, busy = false, reply = null;
  const say = (t) => { note.textContent = t; note.hidden = !t; };
  survey.onCompleting.add((s, options) => {
    if (sent) return;
    options.allow = false;
    if (!cfg.submit && !deliver) { say('This is a preview: nothing is sent.'); return; }
    if (busy) return;
    busy = true; say('Sending…');
    // the same sealed bytes on a retry, so a reply that did arrive is not counted twice
    const body = JSON.stringify(s.data);
    (async () => {
      if (!reply || reply.body !== body) {
        const sid = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
        reply = { body, sealed: await seal(cfg.pub, cfg.id, { sid, at: Date.now(), answers: s.data }) };
      }
      let how = '';
      if (deliver) how = await deliver(reply);
      else {
        const r = await fetch(cfg.submit, { method: 'POST', headers: { 'Content-Type': 'application/x-foldbase-sealed' }, body: reply.sealed });
        if (!r.ok) throw new Error(r.status === 404 ? 'This form is closed.' : r.status === 413 ? 'Your answer is too large. Remove or shrink the files.' : r.status === 429 ? 'Too many answers at once. Try again in a few minutes.' : 'The server did not take it (' + r.status + ').');
      }
      if (how === 'queued') s.completedHtml = '<h3>Saved on this device. It will send when you are online and this page is open.</h3>';
      sent = true; say(''); s.doComplete();
    })().catch((e) => say((e && e.message && !/fetch|network|load/i.test(e.message) ? e.message : 'Could not reach the server.') + ' Your answers are still here: press Send again.')).finally(() => { busy = false; });
  });
  window.SurveyUI.renderSurvey(survey, document.getElementById('form'));
}

const escHtml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const inScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
/** one self-contained HTML page. lib = { core, ui, css, kem }: the vendored files' text. submit = null makes a preview that sends nothing. */
// The key-exchange code (lib.kem, vendor/forms/kem.min.js) is written into the page. The inbox servers' policy lets a page run only what is written in it,
// and whoever serves a separate copy would decide what a visitor's answer is sealed with.
export function buildPage({ id, conf, pub, submit, lib }) {
  if (!lib.kem) throw new Error('the page\u2019s encryption code is missing, so nothing was built');
  const look = conf.look || defaultForm({ name: '', f: [], r: [] }).look;
  const cfg = { id, def: conf.def, theme: themeOf(look), pub: pub || null, submit: submit || null };
  const safeCss = (s) => String(s || '').replace(/<\//g, '<\\/'), safeJs = (s) => s.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer">
<title>${escHtml((conf.def && (typeof conf.def.title === 'string' ? conf.def.title : '')) || 'Form')}</title>
<style>${safeCss(lib.css)}</style>
<style>html,body{margin:0;min-height:100%;background:${safeCss(look.background)};font-family:${safeCss(look.font)}}#note{position:sticky;bottom:0;padding:12px 16px;text-align:center;background:${safeCss(look.card)};color:${safeCss(look.text)};border-top:2px solid ${safeCss(look.accent)}}</style>
<style>${safeCss(look.css)}</style></head>
<body><main id="form"></main><div id="note" role="status" hidden></div>
<noscript>This form needs JavaScript: answers are encrypted in your browser before they are sent.</noscript>
<script>${safeJs(lib.core)}</script>
<script>${safeJs(lib.ui)}</script>
<script>${safeJs(lib.kem)}</script>
<script>(${runForm.toString()})(${inScript(cfg)}, ${sealReply.toString()});</script>
</body></html>`;
}

/* ---- replies into rows ---- */
export const SUBMITTED = 'Submitted';
const FIELD_FOR = { comment: 'longtext', boolean: 'checkbox', dropdown: 'single', radiogroup: 'single', checkbox: 'multi', tagbox: 'multi', ranking: 'multi', rating: 'rating', file: 'attach', signaturepad: 'attach', 'text:number': 'number', 'text:email': 'email', 'text:tel': 'phone', 'text:url': 'url', 'text:date': 'date', 'text:datetime-local': 'datetime' };

/** the fields a form needs that the table lacks (questions added by hand, and the time of sending). Run on publish, by the owner; never from a reply. */
export function missingFields(table, conf, newId) {
  const map = { ...(conf.map || {}) }, add = [];
  const has = (id) => table.f.some((f) => f.id === id);
  for (const q of questions(conf.def)) {
    if (has(q.name) || (map[q.name] && has(map[q.name]))) continue;
    const id = newId(); map[q.name] = id;
    add.push({ id, n: String((typeof q.title === 'string' && q.title) || q.name).slice(0, 120), t: FIELD_FOR[typeOf(q)] || 'text' });
  }
  if (!table.f.some((f) => f.n === SUBMITTED)) add.push({ id: newId(), n: SUBMITTED, t: 'datetime' });
  return { add, map };
}

const MAX_TEXT = 20000;
const dataUrl = (s) => {
  if (typeof s !== 'string' || !s.startsWith('data:')) return null;
  const comma = s.indexOf(','); if (comma < 0 || !s.slice(5, comma).endsWith(';base64')) return null;
  try { return { type: s.slice(5, comma - 7).slice(0, 120), bytes: Uint8Array.from(atob(s.slice(comma + 1)), (c) => c.charCodeAt(0)) }; } catch { return null; }
};
const fileName = (s) => [...String(s || 'file')].map((c) => (c === '/' || c === '\\' || c.charCodeAt(0) < 32 ? '_' : c)).join('').slice(-80);
const plainValue = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : '';
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.slice(0, MAX_TEXT);
  if (Array.isArray(v) && v.every((x) => typeof x === 'string' || typeof x === 'number')) return v.join(', ').slice(0, MAX_TEXT);
  return v == null ? '' : JSON.stringify(v).slice(0, MAX_TEXT);
};

/** the time a sender claims, if it is one a date can hold; else when the thing arrived */
export const claimedTime = (at, arrived) => (Number.isFinite(at) && Math.abs(at) <= 8.64e15 ? at : arrived);

/** one opened reply as a row's values and the files to keep. Only declared questions are read. */
export function replyToRow(table, conf, reply, at) {
  const v = {}, files = [], sid = /^[0-9a-f]{24}$/.test(reply.sid) ? reply.sid : null;   // regex-ok: id format
  if (!sid) return null;
  const has = (id) => table.f.some((f) => f.id === id);
  for (const q of questions(conf.def)) {
    if (!Object.prototype.hasOwnProperty.call(reply.answers, q.name)) continue;
    const fid = has(q.name) ? q.name : (conf.map || {})[q.name];
    if (!fid || !has(fid)) continue;
    const raw = reply.answers[q.name];
    const uploads = q.type === 'file' && Array.isArray(raw) ? raw.slice(0, 20).map((x) => ({ name: x && x.name, data: dataUrl(x && x.content) })) : q.type === 'signaturepad' ? [{ name: 'signature.png', data: dataUrl(raw) }] : null;
    if (uploads) {
      const names = [];
      for (const u of uploads) { if (!u.data) continue; const name = `${sid.slice(0, 6)}-${files.length + 1}-${fileName(u.name)}`; files.push({ name, type: u.data.type, bytes: u.data.bytes }); names.push(name); }
      v[fid] = names.join(', ');
    } else v[fid] = plainValue(raw);
  }
  const when = table.f.find((f) => f.n === SUBMITTED);
  if (when) v[when.id] = new Date(claimedTime(reply.at, at)).toISOString().slice(0, 16).replace('T', ' ');
  return { id: `rsub_${sid}`, v, files };
}

/* ---- automations on answers: your own machine first, Cloudflare only when it is off ---- */
/** where an answer's automation listens in the space (headless.mjs --collect --worker acts on it) */
export const answerPath = (formId) => `form:${formId}`;
/** each question's title by its name: what an automation sees the answers under, here and in the Worker */
export const titlesOf = (def) => Object.fromEntries(questions(def).map((q) => [q.name, typeof q.title === 'string' && q.title ? q.title : q.name]));
/**
 * The event to add to the space for an answer your own devices should act on, or null.
 * conf.automation 'mine': your own machine only, so every answer raises it. 'cloud': your machine first and your Cloudflare when it is off, so only
 * what the Worker left for you (item.yours) raises it, and nothing runs twice.
 */
export function answerEvent(formId, conf, item, reply) {
  if (!(conf.automation === 'mine' || (conf.automation === 'cloud' && item.yours))) return null;
  const titles = titlesOf(conf.def);
  return { path: answerPath(formId), body: Object.fromEntries(Object.entries(reply.answers).map(([k, v]) => [titles[k] || k, v])), headers: {}, ts: item.at };
}

/**
 * Take every waiting reply off the server. `keep(row, item, reply)` adds the row; `saved()` resolves once everything added is stored durably and throws if it
 * is not. A reply is removed from the server only after `saved()`, also when its row is already here (it may be in memory only). A reply that cannot be opened
 * or added is left there and counted; a failure to save is thrown.
 */
export async function collect({ server, id, privateKey, table, conf, keep, saved = async () => {} }) {
  const { inbox = [] } = await server.status(id), have = new Set(table.r.map((r) => r.id));
  let added = 0, unreadable = 0;
  for (const item of inbox) {
    let bytes;
    try { bytes = await server.get(id, item.name); } catch (e) { if (e.status === 404) continue; throw e; }   // another device took it first
    const reply = await openReply(privateKey, id, bytes);
    // a stranger wrote this: whatever it breaks, here or in `keep`, it is counted and left on the server, and the rest still come
    try {
      const row = reply && replyToRow(table, conf, reply, item.at);
      if (!row) { unreadable++; continue; }
      if (!have.has(row.id)) { await keep(row, item, reply); have.add(row.id); added++; }
    } catch { unreadable++; continue; }
    await saved();   // outside the catch above: a full disk is this device's failure, not the sender's
    await server.remove(id, item.name);
  }
  return { added, unreadable };
}
