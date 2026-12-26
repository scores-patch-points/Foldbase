#!/usr/bin/env node
// setup/wizard.mjs: one command that opens a page on this computer, asks what it needs, and sets up a person's own inbox (cloudflare.mjs).
// The page is served by this program to this computer only, nothing is installed, and the program ends when the person is done.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { helped, failed } from '../cli-start.mjs';
import { setUpInbox, TERMS, PRIVACY } from './cloudflare.mjs';
import { latestApp, connectionCode } from './flow.mjs';

const page = (nonce) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Set up your Foldbase inbox</title>
<style nonce="${nonce}">body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:48px auto;padding:0 20px;color:#1d1d1b;background:#fff}@media (prefers-color-scheme:dark){body{color:#eee;background:#17171a}input{background:#222;color:#eee}}h1{font-size:24px}input[type=text],input[readonly]{width:100%;box-sizing:border-box;font:inherit;padding:8px 10px;border:1px solid #999;border-radius:8px}button,a.b{font:inherit;padding:9px 16px;border-radius:8px;border:0;background:#2f6f62;color:#fff;cursor:pointer;text-decoration:none;display:inline-block}button:disabled{opacity:.5;cursor:default}.row{display:flex;gap:8px;margin:6px 0 16px}label{display:block;margin:14px 0}[hidden]{display:none!important}.err{color:#c62828}</style></head><body>
<h1>Your own inbox</h1>
<section id="ask"><p>This gives you a mailbox in a Cloudflare account that is <b>yours</b>. People can send you form answers and files while your computer is off. Form answers are locked in the sender’s browser, so only you can open them. Messages from other services arrive unlocked and are locked on arrival.</p>
<p><b>Cloudflare is a third party.</b> It is a large, well-regarded company, but using it means someone other than you could potentially see your data. The most private way to run automations is on a computer of your own that you leave on.</p>
<label>A name for it<input type="text" id="name" value="foldbase-inbox" maxlength="40"></label>
<label><input type="checkbox" id="own" checked> Also give me my own copy of Foldbase there. It stays at today’s version until you set it up again.</label>
<label><input type="checkbox" id="accept"> I accept Cloudflare’s <a href="${TERMS}" target="_blank" rel="noopener">terms</a> and <a href="${PRIVACY}" target="_blank" rel="noopener">privacy policy</a>.</label>
<p><b>The free space is small: about 500 MB.</b> You can add more room from other services later.</p>
<p>At the end you will have <b>one hour</b> to claim the account by signing up or signing in at Cloudflare. If you miss it, Cloudflare deletes it and you start again.</p>
<button id="go" disabled>Set it up</button></section>
<section id="working" hidden><p id="step" role="status">Starting…</p><p>This can take a minute.</p></section>
<section id="done" hidden>
<h2>1. Claim it now</h2><p><a class="b" id="claim" target="_blank" rel="noopener">Claim my Cloudflare account</a></p><p id="by"></p>
<p id="app" hidden>Your own Foldbase: <a id="appurl" target="_blank" rel="noopener noreferrer"></a></p>
<div id="ready"><h2>2. Connect Foldbase</h2><p><a class="b" id="connect" target="_blank" rel="noopener noreferrer">Open Foldbase and connect</a></p>
<label>Or paste this connection code into <b>My cloud</b> (keep it private)<div class="row"><input readonly id="code"><button data-copy="code">Copy</button></div></label>
<p id="slow" hidden>The inbox is installed but has not answered yet. Give it a few minutes.</p></div>
<p><button id="finish">I have claimed it and copied these</button></p></section>
<p class="err" id="error" role="alert"></p>
<script nonce="${nonce}">
const $ = (id) => document.getElementById(id), key = new URLSearchParams(location.hash.slice(1)).get('k') || '';
history.replaceState(null, '', location.pathname);
const api = (path, body) => fetch(path, { method: body ? 'POST' : 'GET', headers: { 'X-Setup-Key': key, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; });
const show = (id) => { for (const s of ['ask', 'working', 'done']) $(s).hidden = s !== id; };
$('accept').onchange = (e) => { $('go').disabled = !e.target.checked; };
function draw(s) {
  $('error').textContent = s.error || '';
  if (s.state === 'working') { show('working'); $('step').textContent = s.step + '…'; return setTimeout(poll, 700); }
  if (s.state === 'ask') return show('ask');
  show('done'); const r = s.result;
  $('claim').href = r.claimUrl; $('by').textContent = r.claimBy ? 'Claim it before ' + new Date(r.claimBy).toLocaleTimeString() + '.' : 'Claim it within the hour.';
  if (r.url && r.appCommit) { $('app').hidden = false; $('appurl').href = r.url; $('appurl').textContent = r.url; }
  $('ready').hidden = !r.url;
  if (r.url) { $('code').value = r.code; $('connect').href = r.connect; $('slow').hidden = r.answering; if (!r.answering && r.switched === false) $('slow').textContent = 'Installed, but its web address is off. After claiming: Cloudflare dashboard, Workers & Pages, this program, Settings, Domains & Routes, turn on workers.dev.'; }
}
const poll = () => api('/api/status').then(draw).catch((e) => { $('error').textContent = e.message || 'The setup program stopped.'; });
$('go').onclick = () => { $('go').disabled = true; api('/api/start', { name: $('name').value, accept: $('accept').checked, own: $('own').checked }).then(draw).catch((e) => { $('error').textContent = e.message; $('go').disabled = false; }); };
$('finish').onclick = () => api('/api/finish', {}).then(() => { document.body.textContent = 'Done. You can close this tab.'; });
document.addEventListener('click', (e) => { const id = e.target.dataset && e.target.dataset.copy; if (!id) return; $(id).select(); navigator.clipboard.writeText($(id).value).then(() => { e.target.textContent = 'Copied'; }); });
poll();
</script></body></html>`;

export const LIVE_APP = 'https://foldbase.prometheoid.workers.dev/';
export function startWizard({ setUp = setUpInbox, version = latestApp, onFinish = () => {}, port = 0, app = LIVE_APP } = {}) {
  const key = crypto.randomBytes(24).toString('hex');
  let status = { state: 'ask' };
  const server = http.createServer((req, res) => {
    const send = (code, body, type = 'application/json', extra = {}) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...extra }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    // only this computer, under this address: a name pointed at 127.0.0.1 by another site is refused
    const host = `127.0.0.1:${server.address().port}`;
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`)) return send(403, { error: 'not allowed' });
    if (req.method === 'GET' && req.url === '/') { const nonce = crypto.randomBytes(16).toString('base64'); return send(200, page(nonce), 'text/html; charset=utf-8', { 'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'` }); }
    // and only the window this command opened: it alone has the key
    if (req.headers['x-setup-key'] !== key) return send(403, { error: 'This window is not connected to the setup. Run the command again.' });
    if (req.method === 'GET' && req.url === '/api/status') return send(200, status);
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 4096) req.destroy(); });
    req.on('end', () => {
      let body; try { body = JSON.parse(raw || '{}'); } catch { return send(400, { error: 'not understood' }); }
      if (req.method === 'POST' && req.url === '/api/finish') { send(200, { done: true }); return setImmediate(onFinish); }
      if (req.method === 'POST' && req.url === '/api/start') {
        if (body.accept !== true) return send(400, { error: 'Accept Cloudflare’s terms first.' });
        if (status.state === 'working' || status.state === 'done') return send(200, status);   // one account per run, however often the button is pressed
        status = { state: 'working', step: 'Starting' };
        Promise.resolve(body.own ? version() : null).then((appCommit) => setUp({ acceptTerms: true, name: body.name, appCommit, onStep: (step) => { status = { state: 'working', step }; } })).then(
          // their own copy of the app, if they asked for one; otherwise the app this setup was started for
          (result) => { const code = result.url ? connectionCode(result.url, result.operatorToken) : ''; status = { state: 'done', result: { ...result, code, connect: code ? `${result.appCommit ? `${result.url}/` : app}#cloud=${code}` : '' } }; },
          (e) => { status = e.claimUrl ? { state: 'done', error: `The inbox was not finished: ${e.message}`, result: { claimUrl: e.claimUrl, claimBy: e.claimBy } } : { state: 'ask', error: e.message }; });
        return send(200, status);
      }
      return send(404, { error: 'not found' });
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/#k=${key}`, close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }) }));
  });
}

const openBrowser = (url) => {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
};

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]))) {
  helped('usage: foldbase-setup [--no-open] [--app URL]   sets up your own inbox in your browser');
  let w;
  const stop = async () => { await w.close(); process.exit(0); };
  const at = process.argv.indexOf('--app'), app = at > 0 && process.argv[at + 1] ? process.argv[at + 1] : undefined;
  w = await startWizard({ onFinish: stop, ...(app ? { app } : {}) }).catch(failed('foldbase-setup'));
  if (!process.argv.includes('--no-open')) openBrowser(w.url);
  process.stdout.write(`Setup is open in your browser. If it is not, go to:\n  ${w.url}\nPress Ctrl-C to stop.\n`);
  setTimeout(stop, 75 * 60_000).unref();   // longer than the hour a claim has
  process.on('SIGINT', stop);
}
