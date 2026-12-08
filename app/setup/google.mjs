#!/usr/bin/env node
// setup/google.mjs: the terminal route to your own Google Drive storage. It uses clasp, Google's command-line tool for Apps Script, to make the script
// from gas/, upload it and deploy it, so nothing is pasted by hand. You still sign in to Google yourself and allow your script once.
//
// What to know first: clasp's sign-in asks for MUCH more than the script does (managing your Apps Script projects and Google Cloud among them).
// This signs clasp out at the end. The script itself only ever gets "files it creates". The browser route (google-setup.html) never asks for the more.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const CLASP = '@google/clasp@3.4.1';
const SWITCH = 'https://script.google.com/home/usersettings';
const GAS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'gas');

/** run clasp in `cwd`; its sign-in and questions reach the person, and what it prints is also returned */
function realClasp(args, { cwd } = {}) {
  return new Promise((res, rej) => {
    const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['-y', CLASP, ...args], { cwd, stdio: ['inherit', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    child.on('error', rej);
    child.on('close', (code) => (code === 0 ? res(out) : rej(new Error(`clasp ${args[0]} did not finish`))));
  });
}

/** open a page in the person's own browser; the address is printed too, in case nothing opens */
export function openPage(url, platform = process.platform, run = spawn) {
  const [cmd, args] = platform === 'darwin' ? ['open', [url]] : platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  try { run(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* the printed address does */ }
}

/** the deployment's id from what clasp printed (with --json it is a field; an id begins "AKfy") */
export function deploymentId(text) {
  try { const j = JSON.parse(String(text).slice(String(text).indexOf('{'))); if (j.deploymentId) return j.deploymentId; } catch { /* plain words */ }
  const found = /AKfy[A-Za-z0-9_-]{20,}/.exec(String(text));   // regex-ok: Google's deployment id format
  if (!found) throw new Error('Google did not say where it put the script. Run: npx @google/clasp list-deployments');
  return found[0];
}

export async function setUpGoogle({ clasp = realClasp, ask, say = console.log, open = openPage, reach = async (url) => (await fetch(url)).text() }) {
  say(`\nThis makes a small program in YOUR Google account that keeps locked files in your Drive.`);
  say(`Google's command-line tool will ask for broad access to set it up. It is signed out again at the end.`);
  if (!/^y/i.test(await ask('Carry on? (y/n) '))) return null;   // regex-ok: a yes/no keystroke
  say(`\n1. Opening ${SWITCH}`);
  open(SWITCH);
  await ask('   Turn "Google Apps Script API" ON there, then press Return. ');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'foldbase-google-'));
  try {
    say('\n2. Sign in to Google (a browser window opens).');
    await clasp(['login'], { cwd: dir });
    say('\n3. Making the script…');
    await clasp(['create-script', '--type', 'standalone', '--title', 'Foldbase storage'], { cwd: dir });
    // after creating, because creating writes Google's blank settings over ours
    for (const [from, to] of [['foldbase.gs', 'Code.gs'], ['appsscript.json', 'appsscript.json']]) await fs.copyFile(path.join(GAS, from), path.join(dir, to));
    await fs.rm(path.join(dir, 'Code.js'), { force: true });
    await clasp(['push', '--force'], { cwd: dir });
    const url = `https://script.google.com/macros/s/${deploymentId(await clasp(['create-deployment', '--json'], { cwd: dir }))}/exec`;
    say('\n4. Allow your script, once. The editor opens: press Run, then allow it.');
    await clasp(['open-script'], { cwd: dir });
    await ask('   Press Return when you have allowed it. ');
    const answered = await reach(url).catch(() => '');
    say(answered.includes('Foldbase storage') ? '\nIt is live.' : '\nIt did not answer yet. Check that you pressed Run and allowed it.');
    say(`\nYour link (keep it private, like a password). Paste it in Foldbase: My cloud, Google Drive.\n${url}\n`);
    return { url, answering: answered.includes('Foldbase storage') };
  } finally {
    await clasp(['logout'], { cwd: dir }).catch(() => say('Could not sign clasp out. Run: npx @google/clasp logout'));
    await fs.rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  setUpGoogle({ ask: (q) => rl.question(q) }).catch((e) => { console.error(`\n${e.message}`); process.exitCode = 1; }).finally(() => rl.close());
}
