// features.mjs: what this browser can and cannot do here, found by looking at what it has, never by asking whether it is Tor Browser.
// (Asking would be fingerprinting, and it would be wrong: a private window, a hardened Firefox or an old browser lack some of the same things, and a Tor Browser set to Standard has some of
// them back.) Each answer is { ok: true } or { ok: false, why, instead, cause }, in plain words and in one place, so the first screen, Settings and an error all say the same thing.
//
// `cause` says whose doing it is: 'browser' (the browser does not have the thing: nothing a person does to the page changes that) or 'address' (the browser has it, but not at the address this page
// is opened by: a bare address such as 127.0.0.1, or a plain http page; opening it by a web name, localhost or https gives it back). Only 'browser' is what the "no lifeguard on duty" strip is
// about: it speaks of a browser that is switched off or limited, and an address problem is not that. Address problems are still listed in Settings, with what to do about the address.
//
// Not found here, because it cannot be found by looking: whether Google will let a sign-in through. A browser that hides its connection is often turned away by Google, but nothing in the
// browser says so ahead of time, so that is said when it happens (google-setup-help.mjs `explain`). What can be seen ahead is the page's own address, which Google has to accept (`google`).
//
// Typed gap: the reasons name Tor Browser as the usual cause. They come from Tor's own known-issues page (WebAuthn is switched off) and from Tor developers saying WebRTC is switched off at build time;
// both were read in a search, not tried in a Tor Browser here. The checks themselves do not depend on that: they look for the feature.
import { supported as passkeyOk, isAddress } from './keylogin.mjs';

const RECOVERY = 'Use a recovery key: it opens your account the same way, on any browser.';

/** what this browser has, as plain answers. `g` is the global object, so a test can hand in a bare one. */
export function look(g = globalThis) {
  const nav = g.navigator || {}, host = String(g.location?.hostname || '');
  const insecure = g.isSecureContext === false;   // browsers also hide passkeys, service workers and more from an insecure page, so this is asked before "the browser has none"
  const passkey = passkeyOk(g) ? { ok: true }
    : insecure ? { ok: false, why: 'Passkeys need a secure page (https, or localhost), and this page is not one.', instead: RECOVERY, cause: 'address' }
    : !g.PublicKeyCredential || !nav.credentials ? { ok: false, why: 'This browser does not offer passkeys. Tor Browser switches them off.', instead: RECOVERY, cause: 'browser' }
    : { ok: false, why: 'A passkey belongs to a web name, and this page is opened by an address such as 127.0.0.1. Open it as localhost, or by its web name.', instead: 'Or use a recovery key.', cause: 'address' };
  const direct = typeof g.RTCPeerConnection === 'function' ? { ok: true }
    : { ok: false, why: 'This browser makes no direct connections. Tor Browser switches them off, and Tor could not carry them anyway.', instead: 'Your devices still sync through the relay.', cause: 'browser' };
  const video = nav.serviceWorker && direct.ok ? { ok: true }
    : { ok: false, why: 'This browser cannot play a video kept on another device: that needs direct connections and a background worker, and private windows and Tor Browser switch them off.', instead: 'Videos kept on this device still play.', cause: !direct.ok || !insecure ? 'browser' : 'address' };
  const wasm = typeof g.WebAssembly === 'object' ? { ok: true }
    : { ok: false, why: 'Setting up a cloud place needs WebAssembly, and this browser has it switched off. In Tor Browser, choose Standard under the shield icon, then try again.', instead: '', cause: 'browser' };
  // Google accepts a sign-in only from a public web address (or localhost). The page's own address is the one thing that can be known before asking.
  const local = host === 'localhost' || host.endsWith('.localhost');   // regex-ok: a host name, not language
  const warn = local || !host ? null
    : host.endsWith('.onion') ? 'Google signs people in only on public web addresses, and this page is on a .onion address, so Google will most likely turn it away.'   // regex-ok: a host name
    : isAddress(host) ? `Google signs people in only on public web addresses, and this page is opened by an address (${host}), so Google will turn it away. Open it by its web name instead.`
    : !host.includes('.') ? `Google signs people in only on public web addresses, and ${host} is not one, so Google will turn it away.` : null;
  const google = warn ? { ok: true, warn } : { ok: true };
  return { passkey, direct, video, wasm, google };
}

/** the thin strip shown while anything is switched off, or null. `closed` is the key of the one a person already closed: it stays closed until what is missing changes. It makes no promise, and does not say the browser is Tor. */
export function lifeguard(found = look(), closed = '') {
  const key = limits(found).filter((x) => x.cause === 'browser').map((x) => x.id).join(',');   // an address that cannot do passkeys is not a browser that is limited
  return !key || key === closed ? null : { key, title: 'NLGD: no lifeguard on duty.', say: 'Some features are off in this browser, and Foldbase makes no promises about hiding you.' };
}

const TITLES = { passkey: 'Passkeys', direct: 'Direct connections between devices', video: 'Videos kept on another device', wasm: 'Setting up a cloud place' };
/** what is switched off here, in the order a person meets it: { id, title, why, instead, cause } where cause is 'browser' or 'address' */
export function limits(found = look()) {
  return Object.keys(TITLES).filter((id) => !found[id].ok).map((id) => ({ id, title: TITLES[id], why: found[id].why, instead: found[id].instead || '', cause: found[id].cause || 'browser' }));
}
