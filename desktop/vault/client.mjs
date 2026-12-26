// client.mjs: the other end of the vault's socket, for the Foldbase window, a node in the AIs' login, or the editing login.
// It speaks only to the vault: the socket must be the vault login's own, in a folder only that login can change, and the system must say that login is the one listening.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { decoder, encode, peerUid } from './wire.mjs';
import { solid } from './pieces.mjs';
import { vaultPlace } from '../../app/vault-page.mjs';

export const CONFIG = '/Library/Application Support/FoldbaseVault/config.json';
const fail = (code, message) => Object.assign(new Error(message), { code });
/** the vault set up on this Mac, or null. The file is the system's: a program in the person's login cannot name another vault */
export function installed(file = CONFIG, owners = [0]) { if (process.platform !== 'darwin' || !fs.existsSync(file)) return null; const bad = solid(file, owners); if (bad) throw fail('GROUND', bad); return JSON.parse(fs.readFileSync(file, 'utf8')); }

export async function connect(config, { peer = peerUid, onEvent = () => {}, onClose = () => {} } = {}) {
  const { socket, vault } = config, bad = solid(path.dirname(socket), [0, vault]), st = fs.lstatSync(socket);
  if (bad || !st.isSocket() || st.uid !== vault) throw fail('NOT_VAULT', 'Something else is in the vault’s place.');
  const s = net.createConnection({ path: socket }), waits = new Map(); let n = 0;
  s.pause(); await new Promise((yes, no) => { s.once('connect', yes); s.once('error', no); });
  if (await peer(s) !== vault) { s.destroy(); throw fail('NOT_VAULT', 'Something else is in the vault’s place.'); }
  const end = () => { for (const w of waits.values()) w.no(fail('CLOSED', 'The vault closed.')); waits.clear(); onClose(); };
  s.on('error', () => {}); s.on('close', end);
  s.on('data', decoder((h, body) => { if (h.event) return onEvent(h); const w = waits.get(h.n); if (!w) return; waits.delete(h.n); if (h.ok) { const b = Buffer.from(body); w.yes({ ...h, ...(h.listed ? { names: JSON.parse(b.toString('utf8')) } : {}), body: b }); } else w.no(fail(h.code, h.message)); }, { bad: () => s.destroy() }));
  s.resume();
  const ask = (op, args = {}, body) => new Promise((yes, no) => { if (s.destroyed) return no(fail('CLOSED', 'The vault closed.')); const m = encode({ ...args, op, n: ++n }, body); waits.set(n, { yes, no }); s.write(m); });
  return { ask, close: () => s.destroy(), closed: () => s.destroyed };
}

/** ask the security chip, through the small program in the vault's own folder. Its answer is sealed to the vault: nothing here can read it */
export const chip = (config, what, input) => new Promise((yes, no) => {
  const file = config.enclave; if (!file) return no(fail('unavailable', 'This Mac has no Touch ID to use here.'));
  if (config.owners !== 'test') { const bad = solid(file, [0]); if (bad) return no(fail('GROUND', bad)); }
  let said = ''; const c = spawn(file, [what], { stdio: ['pipe', 'pipe', 'ignore'], env: {}, timeout: 120_000 });
  c.stdin.on('error', () => {}); c.stdout.on('data', (d) => { said += d; }); c.on('error', () => no(fail('unavailable', 'Touch ID is not available.')));
  c.on('close', () => { let j; try { j = JSON.parse(said); } catch { j = { error: 'failed' }; } if (j.error) no(fail(j.error, WORDS[j.error] || 'Touch ID did not work.')); else yes(j); });
  c.stdin.end(input ? JSON.stringify(input) : '');
});
const WORDS = { locked: 'Unlock your Mac first.', cancelled: 'Cancelled.', refused: 'That was not you.', unavailable: 'Touch ID is not available.' };
const askChip = (config, a) => chip(config, 'open', { blob: a.blob, eph: a.eph, to: a.to, id: a.id, kind: a.kind }).then((r) => ({ id: a.id, eph: r.eph, box: r.box }));

/** open it: Touch ID, and the passphrase the first time after a restart (`passphrase` is a function, called only if it is needed) */
export async function unlock(v, config, { passphrase }) {
  const { pass, ask } = await v.ask('unlock.start'), typed = pass || !ask ? await passphrase() : undefined;
  // the touch comes last: a question to the chip lasts two minutes, and typing may take longer
  const q = ask && typed !== undefined ? (await v.ask('unlock.start')).ask : ask;
  await v.ask('unlock.finish', { ...(q ? await askChip(config, q) : {}), ...(typed !== undefined ? { passphrase: typed } : {}) });
}
/** put the chip's lock on: a new key, tried once with a touch before anything depends on it */
export async function useChip(v, config) { const { ask } = await v.ask('setup.chip', await chip(config, 'make')); await v.ask('setup.proof', await askChip(config, ask)); }

/** the whole of setting up. `show(recoveryKey)` shows it once and gives back what the person typed; asked again while it is wrong */
export async function setUp(v, config, { passphrase, show, withoutChip = async () => {} }) {
  const { recoveryKey } = await v.ask('setup.begin', { passphrase }); let key = recoveryKey;
  for (;;) { const typed = await show(key); if (typed === null) throw fail('cancelled', 'Cancelled.'); try { await v.ask('setup.confirm', { recoveryKey: typed }); break; } catch (e) { if (e.code !== 'WRONG') throw e; } }
  key = null; return finish(v, config, { withoutChip });
}
/** the last steps, also after a set-up that was stopped half way: the chip if there is one, then the vault's own check, and only then is it on */
export async function finish(v, config, { withoutChip = async () => {} } = {}) {
  let on = (await v.ask('hello')).chip;
  if (!on && config.enclave) try { await useChip(v, config); on = true; } catch (e) { await withoutChip(e); }   // the passphrase alone, and the person is told
  await v.ask('setup.finish'); return { chip: on };
}

/** the four things the page may ask, in the shape vault-page.mjs wants. `under`: the part of the vault this caller is kept to */
export const asker = (v, under = '') => async (op, name = '', body, fresh) => {
  const c = typeof v === 'function' ? v() : v; if (!c) return { ok: false, code: 'LOCKED', message: 'Locked.' };
  if (!['list', 'get', 'put', 'remove'].includes(op) || typeof name !== 'string') return { ok: false, code: 'OP', message: 'Not known.' };
  try { const r = await c.ask(op, op === 'list' ? { under: under + name } : { name: under + name, ...(fresh ? { fresh: true } : {}) }, op === 'put' ? body : undefined); return { ok: true, there: r.there, ...(r.names ? { names: r.names.map((n) => n.slice(under.length)) } : {}), ...(op === 'get' && r.there ? { body: new Uint8Array(r.body) } : {}) }; }
  catch (e) { return { ok: false, code: e.code || '', message: e.message }; }
};
/** a Foldbase kept in the vault, opened by Node: the page's own places (app/vault-page.mjs) */
export const vaultBackend = (v, store) => vaultPlace(asker(v, 'p/'), store);
