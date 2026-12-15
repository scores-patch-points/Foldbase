// chrome.mjs: a Chrome of a test's own, for the e2e scripts here: where it is, starting it on a new and empty profile, and speaking the DevTools
// protocol to it with Node's own WebSocket (no Playwright, no dependency). Stopping it is the caller's: the process is handed back.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** CHROME, or the usual places; undefined where there is none, and then an e2e says so and exits 0 */
export const CHROME = process.env.CHROME || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
].find((p) => existsSync(p));

/** start it with its profile in `profile` (the caller's, not used before). Resolves once its debugger answers: { process, port, version } */
export async function launch(profile, { headless = true, args = [] } = {}) {
  // the mock keychain: a test browser never asks for, or writes to, this computer's own
  const child = spawn(CHROME, [...(headless ? ['--headless=new'] : []), '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', ...args, 'about:blank'], { stdio: 'ignore' });
  // with port 0 Chrome writes the port it chose into DevToolsActivePort
  let port = '';
  for (let i = 0; i < 300 && !port; i++) { await sleep(100); port = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0].trim(); }
  let version = null;
  for (let i = 0; port && i < 100 && !version; i++) { version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json()).catch(() => null); if (!version) await sleep(100); }
  if (!version) { child.kill(); throw new Error('Chrome did not start'); }
  return { process: child, port: Number(port), version };
}

/** a connection to a debugger address: send(method, params, sessionId) -> result, on(listener) for every event */
export async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  let id = 0; const pending = new Map(), listeners = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); if (m.error) p.reject(new Error(`CDP ${JSON.stringify(m.error)}`)); else p.resolve(m.result); }
    else if (m.method) for (const f of listeners) f(m);
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
  return { send, on: (f) => { listeners.push(f); }, close: () => ws.close() };
}

/** a new tab on the browser's connection; resolves to the session id its calls are sent with */
export async function openTab(cdp) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  return (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
}
