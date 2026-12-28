// forms-google.mjs: a form whose answers wait in the owner's own Google Form, with no server. The visitor's page seals the answer (forms.mjs) and files the sealed
// bytes as the text of one question; the owner's device reads them back with the Forms API and opens them. Google sees the address, the time and a size band, never
// the answer. The form's definition and public key travel in the link's fragment, which no server is sent.
//
// MEASURED 2026-12-28, one form: a text answer of 32,500 characters was kept whole and 32,890 was refused (413). So a reply padded to 16,384 bytes fits and the next
// size up does not: files do not go this way. NOT MEASURED: anything the Forms API does here has run only against a stand-in (test/forms-google.test.mjs).

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';   // only files this app made: the form, and its answers
export const MAX_CHARS = 32000;
const API = 'https://forms.googleapis.com/v1/forms', DRIVE = 'https://www.googleapis.com/drive/v3/files';
const ACTION = /^https:\/\/docs\.google\.com\/forms\/d\/e\/[\w-]+\/formResponse$/;   // regex-ok: an address
const ENTRY = /^\d{1,12}$/;   // regex-ok: a number

/** whether a form's questions can go this way -> '' or why not */
export const refusal = (questions) => (questions.some((q) => q.type === 'file') ? 'Google Forms cannot take files. Keep this form on your server.' : '');

// Written into the visitor's page, so it uses nothing from this module. Google answers no other site's page, so arrival cannot be confirmed: only that it was sent.
export async function deliverToGoogle(google, sealed, fetcher = (...a) => fetch(...a)) {
  if (!/^https:\/\/docs\.google\.com\/forms\/d\/e\/[\w-]+\/formResponse$/.test(google.action) || !/^\d{1,12}$/.test(google.entry)) throw new Error('This link is not safe.');   // regex-ok: an address, a number
  let s = '';
  for (let i = 0; i < sealed.length; i += 0x8000) s += String.fromCharCode(...sealed.subarray(i, i + 0x8000));
  const text = btoa(s);
  if (text.length > 32000) throw new Error('Your answer is too long. Shorten it.');
  await fetcher(google.action, { method: 'POST', mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', body: new URLSearchParams({ ['entry.' + google.entry]: text }) });
}

const unbase64 = (s) => { try { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); } catch { return new Uint8Array(0); } };

async function call(token, url, { method = 'GET', body, fetcher }) {
  const r = await fetcher(url, { method, headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  if (r.ok) return r.json();
  const why = await r.text().catch(() => '');
  if (/SERVICE_DISABLED|has not been used|is disabled/.test(why)) throw Object.assign(new Error('Google Forms is not switched on in your project.'), { code: 'off' });   // regex-ok: Google's message
  throw Object.assign(new Error(r.status === 401 ? 'Sign in to Google again.' : `Google answered ${r.status}.`), { status: r.status });
}

/** make the Google Form answers go into, publish it, and let anyone with the link answer. -> { formId, action, entry } */
export async function makeForm({ token, title, fetcher = (...a) => fetch(...a) }) {
  const post = (url, body) => call(token, url, { method: 'POST', body, fetcher });
  const made = await post(API, { info: { title, documentTitle: `${title} (Foldbase answers)` } });
  const id = made.formId;
  const added = await post(`${API}/${id}:batchUpdate`, { requests: [{ createItem: { item: { title: 'sealed', questionItem: { question: { textQuestion: { paragraph: true } } } }, location: { index: 0 } } }] });
  // the page posts to entry.<number>; the API names the same question in hex
  const entry = String(parseInt(added.replies?.[0]?.createItem?.questionId?.[0] || '', 16));
  await post(`${API}/${id}:setPublishSettings`, { publishSettings: { publishState: { isPublished: true, isAcceptingResponses: true } } });
  await post(`${DRIVE}/${id}/permissions`, { type: 'anyone', role: 'reader', view: 'published' });
  const action = String(made.responderUri || '').replace(/\/viewform.*$/, '/formResponse');   // regex-ok: an address
  if (!ACTION.test(action) || !ENTRY.test(entry)) throw new Error('Google made the form but did not say where answers go.');
  return { formId: id, action, entry };
}

export const setOpen = ({ token, formId, open, fetcher = (...a) => fetch(...a) }) => call(token, `${API}/${formId}:setPublishSettings`,
  { method: 'POST', body: { publishSettings: { publishState: { isPublished: true, isAcceptingResponses: open } } }, fetcher });

/**
 * The waiting answers, in the shape forms.mjs collect() takes. Google keeps every response, so "remove" remembers it was taken: `taken` is a Set of response ids
 * kept with the form, and `keepTaken()` stores it. Without that a row the owner deleted would come back.
 */
export function googleSource({ formId, token, taken, keepTaken = async () => {}, fetcher = (...a) => fetch(...a) }) {
  const waiting = new Map();
  return {
    async status() {
      let page = '';
      waiting.clear();
      do {
        const r = await call(token, `${API}/${formId}/responses${page ? `?pageToken=${encodeURIComponent(page)}` : ''}`, { fetcher });
        for (const x of r.responses || []) {
          if (taken.has(x.responseId)) continue;
          const text = Object.values(x.answers || {})[0]?.textAnswers?.answers?.[0]?.value || '';
          waiting.set(x.responseId, { name: x.responseId, at: Date.parse(x.createTime) || Date.now(), text });
        }
        page = r.nextPageToken || '';
      } while (page);
      return { open: true, inbox: [...waiting.values()].map(({ name, at }) => ({ name, at })).sort((a, b) => a.at - b.at) };
    },
    async get(_id, name) { return unbase64(waiting.get(name)?.text || ''); },
    async remove(_id, name) { taken.add(name); await keepTaken(); },
  };
}

/* ---- the link ---- */
const b64url = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', ''); };
const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** everything the visitor's page needs, after the # */
export async function linkFor(page, { id, def, look, pub, action, entry }) {
  const packed = await through(new TextEncoder().encode(JSON.stringify({ id, def, look, pub, action, entry })), new CompressionStream('deflate-raw'));
  return `${page}#g=${b64url(packed)}`;
}
export async function readLink(packed) {
  const bytes = unbase64(String(packed).replaceAll('-', '+').replaceAll('_', '/'));
  const v = JSON.parse(new TextDecoder().decode(await through(bytes, new DecompressionStream('deflate-raw'))));
  if (!v || !v.def || !v.pub || !v.id || !ACTION.test(v.action) || !ENTRY.test(v.entry)) throw new Error('This link is incomplete or not safe.');
  return v;
}
