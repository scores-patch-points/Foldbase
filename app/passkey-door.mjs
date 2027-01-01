// passkey-door.mjs: a passkey for a copy of Foldbase that has no web name of its own (the Mac, Windows and Linux app, whose page is at 127.0.0.1).
//
// A passkey belongs to a web name, so one made on foldbase.org works in every browser and on the phone, but never in the app's own window. So the app asks for it at foldbase.org/passkey.html, in the person's
// own browser, and the answer comes back to this computer. What comes back is the passkey's secret, so:
//   - it is sealed on that page to a key made here for this one ask (X-Wing, pq-wrap.mjs), and bound to a random mark of the ask: what the browser keeps in its history opens nothing;
//   - the page sends it to 127.0.0.1 and to no other address, whatever the link says, so a site that opens the page learns nothing;
//   - both screens show the same four figures, so a question the person did not start can be told from one they did.
// What this does not stop: another program running as this person on this computer, that opens the page itself and is told yes. The four figures and the words on the page are the only guard there.
import { newBox, wrapKey, unwrapKey } from './keys/con-figure/pq-wrap.mjs';

export const RP = 'foldbase.org';   // the name the passkeys belong to: the same ones the website uses
const NS = 'foldbase-passkey-door/1', te = new TextEncoder(), td = new TextDecoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''), unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const isHex = (s, least, most) => typeof s === 'string' && s.length >= least && s.length <= most && s.length % 2 === 0 && /^[0-9a-f]+$/.test(s);   // regex-ok: hex format
const aad = (state) => `${NS}|${state}`;

/** the four figures both screens show for one ask */
export async function figuresOf(box, state) { const d = await crypto.subtle.digest('SHA-256', te.encode(`${NS}|figures|${state}|${box}`)); return String(new DataView(d).getUint32(0) % 10000).padStart(4, '0'); }

/** what is asked, as the part of the address after the #, which no server is sent */
export const askText = (a) => new URLSearchParams({ op: a.op, state: a.state, box: a.box, salt: a.salt || '', name: a.name || '', ids: (a.ids || []).join('.'), not: (a.not || []).join('.'), port: String(a.port), ...(a.largeBlob ? { lb: a.largeBlob.read ? 'r' : 'w', ...(a.largeBlob.write ? { lbw: a.largeBlob.write } : {}) } : {}) }).toString();
/** the same, read on the page: null where anything is not what an app would ask */
export function readAsk(text) {
  const q = new URLSearchParams(String(text).replace(/^#/, '')), get = (k) => q.get(k) || '', list = (k) => (get(k) ? get(k).split('.') : []), port = Number(get('port'));   // regex-ok: address
  const lb = get('lb'), lbw = get('lbw');
  let largeBlob;
  if (lb === 'r') largeBlob = { read: true };
  else if (lb === 'w' && isHex(lbw, 2, 2048)) largeBlob = { write: lbw };
  else if (lb) return null;
  const a = { op: get('op'), state: get('state'), box: get('box'), salt: get('salt'), name: get('name').slice(0, 80), ids: list('ids'), not: list('not'), port, ...(largeBlob ? { largeBlob } : {}) };
  const good = ['get', 'create'].includes(a.op) && isHex(a.state, 32, 32) && a.box.startsWith('xw1.') && isHex(a.box.slice(4), 2432, 2432) && (a.salt === '' || isHex(a.salt, 2, 128)) && Number.isInteger(port) && port >= 1024 && port <= 65535 && [...a.ids, ...a.not].every((x) => isHex(x, 2, 2046)) && a.ids.length <= 20 && a.not.length <= 20;
  return good ? a : null;
}
/** the only place an answer is ever sent: this computer */
export const backTo = (a, sealed) => `http://127.0.0.1:${a.port}/passkey-back?${new URLSearchParams({ state: a.state, sealed })}`;
/** on the page: the answer, sealed to the app that asked */
export const sealAnswer = async (a, said) => JSON.stringify(await wrapKey(a.box, hex(te.encode(JSON.stringify(said))), { aad: aad(a.state) }));

/** something that answers create() and get() as navigator.credentials does, by asking in the person's browser. `host.ask(asked)` opens the page and gives what came back, sealed, or null if nothing did;
 *  `show(figures, cancel)` puts the figures on this screen and gives a way to take them off */
export function doorCredentials({ host, show = shown }) {
  async function through(op, publicKey) {
    const key = newBox(), state = hex(random(16)), ids = (l) => (l || []).map((x) => hex(x.id));
    const salt = publicKey.extensions?.prf?.eval?.first ? hex(publicKey.extensions.prf.eval.first) : '';
    const want = publicKey.extensions?.largeBlob;
    const largeBlob = want?.read ? { read: true } : want?.write ? { write: hex(new Uint8Array(want.write)) } : undefined;
    const asked = { op, state, box: key.pub, salt, name: publicKey.user ? publicKey.user.name : '', ids: ids(publicKey.allowCredentials), not: ids(publicKey.excludeCredentials), ...(largeBlob ? { largeBlob } : {}) };
    const none = (m = 'No passkey was used.') => Object.assign(new Error(m), { name: 'NotAllowedError' }), off = show(await figuresOf(key.pub, state), () => host.cancel());
    let sealed; try { sealed = await host.ask(asked); } finally { off(); }
    if (sealed && sealed.error) throw new Error(sealed.error);
    if (!sealed) throw none();
    let wrap = null; try { wrap = JSON.parse(sealed); } catch (e) { /* refused below */ }
    const open = await unwrapKey(key.secret, wrap, { aad: aad(state) }); if (!open) throw new Error('What came back was not made for this ask. Try again.');
    const said = JSON.parse(td.decode(unhex(open))); if (said.no) throw none(said.no);
    const first = said.prf ? unhex(said.prf) : null, blob = said.blob ? unhex(said.blob) : null;
    const ext = {};
    if (first) ext.prf = { enabled: true, results: { first } };
    else if (said.prfEnabled === false) ext.prf = { enabled: false };
    if (said.largeBlobSupported === true) ext.largeBlob = { supported: true };
    if (blob) ext.largeBlob = { ...(ext.largeBlob || {}), blob };
    if (said.written === true) ext.largeBlob = { ...(ext.largeBlob || {}), written: true };
    return { rawId: unhex(said.id), getClientExtensionResults: () => ext };
  }
  return { create: ({ publicKey }) => through('create', publicKey), get: ({ publicKey }) => through('get', publicKey) };
}
/** the figures, over the app's own page */
function shown(figures, cancel) {
  const o = document.createElement('div'); o.id = 'pkdoor'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-label', 'Passkey'); o.style.cssText = 'position:fixed;inset:0;z-index:2600;background:rgba(0,0,0,.5);display:flex;padding:18px;overflow:auto';
  o.innerHTML = '<div class="card" style="margin:auto;width:min(380px,100%);padding:18px;text-align:center"><div class="note">Go on in your browser. It shows these figures:</div><div id="pkfig" style="font:600 34px ui-monospace,monospace;letter-spacing:6px;margin:12px 0"></div><button class="b g" type="button">Cancel</button></div>';
  o.querySelector('#pkfig').textContent = figures; o.querySelector('button').onclick = cancel; document.body.append(o); return () => o.remove();
}

const host = (g) => (g.foldbaseHost && g.foldbaseHost.passkey) || null;
/** is this a copy that has to ask in a browser? */
export const viaDoor = (g = globalThis) => !!host(g);
let made = null;
/** what to ask for a passkey here, and the name it belongs to */
export const here = (g = globalThis) => (viaDoor(g) ? { credentials: (made ||= doorCredentials({ host: host(g) })), rpId: RP } : { credentials: g.navigator?.credentials, rpId: g.location?.hostname });
