'use strict';
// gcloud.cjs: Google's own command-line tool, where the person has it on this computer: signing it in (its own page, in the person's browser), making their project
// and switching the services on (app/setup/own-app.mjs). Every call is an argument list, never a shell line, and nothing gcloud says is logged.
const nodeChild = require('node:child_process');
const nodeFs = require('node:fs');
const nodePath = require('node:path');

/** where gcloud is, or ''. An app started from the Dock has almost no PATH, so the usual install places are looked in too. Windows' gcloud is a .cmd file, which only
 *  a shell can start: there the person has Cloud Shell instead. */
function findGcloud({ env = process.env, platform = process.platform, exists = nodeFs.existsSync } = {}) {
  if (platform === 'win32') return '';
  const home = env.HOME || '';
  const dirs = [...String(env.PATH || '').split(':'), ...(home ? [nodePath.join(home, 'google-cloud-sdk', 'bin')] : []), '/opt/homebrew/bin', '/usr/local/bin', '/opt/homebrew/share/google-cloud-sdk/bin', '/usr/local/share/google-cloud-sdk/bin', '/usr/lib/google-cloud-sdk/bin', '/snap/bin'];
  for (const d of dirs) { if (!d || !nodePath.isAbsolute(d)) continue; const at = nodePath.join(d, 'gcloud'); if (exists(at)) return at; }
  return '';
}

/** what went wrong, from what gcloud itself printed: { code, message } */
function failure(err) {
  const text = String(err || '');
  if (/terms of service|TOS_VIOLATION|accept.{0,20}terms/i.test(text)) return { code: 'terms', message: 'Accept Google Cloud’s terms, then try again.' };   // regex-ok: gcloud's message
  if (/reauth|invalid_grant|auth login/i.test(text)) return { code: 'login', message: 'Google wants you to sign in again.' };   // regex-ok: gcloud's message
  const line = text.split('\n').map((l) => l.trim()).find((l) => l.startsWith('ERROR:')) || text.trim().split('\n').pop() || 'no reason given';
  return { code: 'gcloud', message: `gcloud: ${line.replace('ERROR: ', '').slice(0, 240)}` };
}

function createGcloud({ bin, execFile = nodeChild.execFile, env = process.env }) {
  const running = new Set();
  let cancelled = 0;
  const run = (args, timeout) => new Promise((resolve) => {
    const child = execFile(bin, args, { timeout, maxBuffer: 1 << 20, env: { ...env, PATH: [env.PATH, nodePath.dirname(bin), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(':') } }, (e, out, err) => { running.delete(child); resolve({ ok: !e, out: String(out || ''), err: String(err || (e && e.message) || '') }); });
    running.add(child);
  });
  /** the account gcloud is signed in with, or '' */
  const account = async () => { const r = await run(['auth', 'list', '--filter=status:ACTIVE', '--format=value(account)'], 30000); const a = r.ok ? r.out.trim().split('\n')[0] : ''; return /^[^\s@-][^\s@]*@[^\s@]+$/.test(a) ? a : ''; };   // regex-ok: an address, which can never be read as an option

  /** make the project and switch the services on. A second run of a half-done one finishes it. -> { account } */
  async function make({ project, name, apis, another = false }) {
    const mine = cancelled, stopped = () => { if (cancelled !== mine) throw Object.assign(new Error('Cancelled'), { code: 'cancelled' }); };
    const must = (r) => { stopped(); if (!r.ok) { const f = failure(r.err); throw Object.assign(new Error(f.message), { code: f.code }); } };
    let who = another ? '' : await account(); stopped();
    if (!who) { must(await run(['auth', 'login', '--brief'], 5 * 60 * 1000)); who = await account(); stopped(); if (!who) throw Object.assign(new Error('gcloud is not signed in.'), { code: 'login' }); }
    const made = await run(['projects', 'create', project, `--name=${name}`, `--account=${who}`, '--quiet'], 3 * 60 * 1000); stopped();
    if (!made.ok) {
      const there = /already (in use|exists)/i.test(made.err);   // regex-ok: gcloud's message
      if (!there) must(made);
      const ours = await run(['projects', 'describe', project, '--format=value(projectId)', `--account=${who}`], 60000); stopped();
      if (!ours.ok) throw Object.assign(new Error('That project name is taken. Try again.'), { code: 'taken' });
    }
    must(await run(['services', 'enable', ...apis, `--project=${project}`, `--account=${who}`, '--quiet'], 5 * 60 * 1000));
    return { account: who };
  }
  const cancel = () => { cancelled++; for (const c of running) { try { c.kill(); } catch { /* gone */ } } running.clear(); };
  return { account, make, cancel };
}

module.exports = { findGcloud, createGcloud, failure };
