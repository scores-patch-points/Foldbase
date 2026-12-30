// "Sign in with Google" in the Android app, on the page's own code: the phone's browser with the secret kept here, and nothing offered by a shell that
// could not bring the answer back. No Google and no phone: the sign-in functions are stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { FULL_SCOPES } from '../setup/own-app.mjs';

const src = fs.readFileSync(new URL('../google-ui.js', import.meta.url), 'utf8');
const code = src.slice(src.indexOf('const googleTokenKeep'), src.indexOf('/** a new hour from what is kept')) + src.slice(src.indexOf('const googleCanOAuth'), src.indexOf('/** what the mailbox of a sign-in at Google holds'));
const ID = '4242-mine.apps.googleusercontent.com';
function page({ shell, back = true, held = null }) {
  const calls = [], kept = {};
  const window = { EODB_GOOGLE: {}, EODB_PIPE_WIDE: 'wss://pipe/', EODB_SHELL: shell, EODB_GOOGLE_BACK: back, EODB_GKEY_HELD: held, EODB_OWNAPP: { FULL_SCOPES },
    EODB_GMAIL: { isClientId: () => true, signInApp: (o) => (calls.push(['app', o]), { done: Promise.resolve({ token: 't', until: 9 }) }), signInWeb: (o) => (calls.push(['web', o]), { done: Promise.resolve({ token: 't', until: 9 }) }) } };
  const ctx = vm.createContext({ window, GMAIL: {}, gmailClientId: () => ID, gmailDialog: (k) => calls.push(['dialog', k]), gmailAt: () => ({ api: 'https://api.test' }),
    localStorage: { getItem: () => null }, sessionStorage: { setItem: (k, v) => { kept[k] = v; } }, fetch: async () => ({ ok: true, json: async () => ({ emailAddress: 'me@gmail.com' }) }) });
  vm.runInContext(code + '\nglobalThis.can = googleCanOAuth; globalThis.go = googleWebSignIn;', ctx);
  return { ctx, calls, kept };
}

test('the Android app signs in in the phone’s browser with the secret it was given, for all the permissions', async () => {
  const p = page({ shell: { kind: 'android' }, held: { clientId: ID, clientSecret: 'S' } });
  assert.equal(p.ctx.can(), true);
  assert.deepEqual({ ...(await p.ctx.go()) }, { address: 'me@gmail.com', oauth: true });
  assert.equal(p.calls[0][0], 'app'); assert.equal(p.calls[0][1].clientSecret, 'S'); assert.equal(p.calls[0][1].scope, [...FULL_SCOPES, 'https://www.googleapis.com/auth/drive.install'].join(' '));
});

test('without the secret it asks for it; a shell that cannot bring an answer back offers nothing; a browser needs no secret', async () => {
  const none = page({ shell: { kind: 'android' } }); assert.equal(await none.ctx.go(), null); assert.deepEqual(none.calls, [['dialog', 'setup']]);
  assert.equal(page({ shell: { kind: 'android' }, back: false }).ctx.can(), false);
  const web = page({ shell: undefined }); await web.ctx.go(); assert.equal(web.calls[0][0], 'web'); assert.ok(!('clientSecret' in web.calls[0][1]));
});
