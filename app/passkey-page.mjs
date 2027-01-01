// passkey-page.mjs: what passkey.html does. The Foldbase app on this computer asked for a passkey (passkey-door.mjs): it is used here, where it belongs, and its secret goes back sealed to that app.
import { readAsk, figuresOf, sealAnswer, backTo, RP } from './passkey-door.mjs';

const $ = (id) => document.getElementById(id), say = (t) => { $('say').textContent = t; };
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''), unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
const random = (n) => crypto.getRandomValues(new Uint8Array(n)), keys = (ids) => ids.map((id) => ({ type: 'public-key', id: unhex(id) }));
const asked = readAsk(location.hash);
history.replaceState(null, '', location.pathname);
const name = location.hostname === 'localhost' ? 'localhost' : RP;   // localhost: a copy being worked on
const prfOf = (c) => c.getClientExtensionResults()?.prf?.results?.first;
const back = async (said) => { const to = backTo(asked, await sealAnswer(asked, said)); $('acts').hidden = true; $('fig').hidden = true; say('Go back to Foldbase.'); location.replace(to); };

if (window.top !== window) say('This page does not open inside another.');
else if (!asked) say('Open this from the Foldbase app.');
else if (!window.PublicKeyCredential || !navigator.credentials) say('This browser has no passkeys. Use your password in Foldbase.');
else {
  const prf = asked.salt ? { prf: { eval: { first: unhex(asked.salt) } } } : {};
  const lb = asked.largeBlob ? { largeBlob: asked.largeBlob.read ? { read: true } : { write: unhex(asked.largeBlob.write) } } : {};
  const exts = { ...prf, ...lb }; let made = null;
  const get = (ids) => navigator.credentials.get({ publicKey: { challenge: random(32), rpId: name, allowCredentials: keys(ids), userVerification: 'required', extensions: exts } });
  const create = () => navigator.credentials.create({ publicKey: { challenge: random(32), rp: { id: name, name: 'Foldbase' }, user: { id: random(16), name: asked.name || 'Foldbase', displayName: asked.name || 'Foldbase' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' }, excludeCredentials: keys(asked.not), extensions: { ...prf, largeBlob: { support: 'preferred' } } } });
  $('what').textContent = asked.op === 'create' ? 'Make a passkey' : 'Use your passkey';
  say('Go on only if Foldbase on this computer shows:'); $('fig').textContent = await figuresOf(asked.box, asked.state); $('fig').hidden = false; $('acts').hidden = false;
  $('no').onclick = () => back({ no: 'You stopped it in the browser.' });
  $('go').onclick = async () => {
    $('go').disabled = true;
    try {
      let c = asked.op === 'create' && !made ? await create() : await get(made ? [made] : asked.ids);
      const ex = c.getClientExtensionResults?.() || {};
      if (asked.op === 'create' && !made && !prfOf(c) && ex.prf?.enabled) { made = hex(c.rawId); say('Once more, to check it.'); $('go').disabled = false; return; }   // some give the secret only on a later use
      const said = { id: hex(c.rawId), prf: prfOf(c) ? hex(prfOf(c)) : '', prfEnabled: ex.prf?.enabled, largeBlobSupported: ex.largeBlob?.supported === true };
      if (ex.largeBlob?.blob) said.blob = hex(new Uint8Array(ex.largeBlob.blob));
      if (ex.largeBlob?.written === true) said.written = true;
      await back(said);
    } catch (e) { say(e && e.name === 'NotAllowedError' ? 'No passkey was used. Try again, or use your password in Foldbase.' : String((e && e.message) || e)); $('go').disabled = false; }
  };
}
