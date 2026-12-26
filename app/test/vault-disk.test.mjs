// The vault and an open project disk (desktop/vault/start.cjs with desktop/disk.cjs): however the vault locks, the disk is told. A real vault service, run as this login; the windows are stood in for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { startVault } from '../../desktop/vault/service.mjs';
import { connect, setUp } from '../../desktop/vault/client.mjs';

const need = createRequire(import.meta.url), start = need('../../desktop/vault/start.cjs'), WORDS = 'made-up words for a test';
const until = async (f, ms = 15_000) => { const end = Date.now() + ms; while (!await f() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); return f(); };

test('an open project disk is closed with the vault, whoever locked it; not when only the vault was idle', { skip: process.platform !== 'darwin' && 'macOS only', timeout: 120_000 }, async (t) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fbv-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  for (const n of ['data', 'run', 'ud']) fs.mkdirSync(path.join(d, n), { mode: n === 'run' ? 0o755 : 0o700 });
  const uid = process.getuid(), config = { v: 1, person: uid, vault: uid, ai: null, edit: null, app: null, data: path.join(d, 'data'), socket: path.join(d, 'run', 'v.sock'), enclave: null }, file = path.join(d, 'config.json');
  fs.writeFileSync(file, JSON.stringify(config), { mode: 0o644 });
  let ahead = 0; const v = await startVault({ config, stretch: { N: 1024, r: 8, p: 1 }, screen: async () => true, now: () => Date.now() + ahead, limits: { tickMs: 1e8, sleptMs: 1e12 } }); let up = true; const stop = async () => { if (up) { up = false; await v.stop(); } }; t.after(stop);
  { const c = await connect(config); await setUp(c, config, { passphrase: WORDS, show: async (k) => k }); await c.ask('home'); c.close(); await until(() => !v.state().open); }

  const said = [], handlers = {}, power = Object.assign(new EventEmitter(), { getSystemIdleTime: () => 0 });
  class Window extends EventEmitter { constructor() { super(); this.webContents = Object.assign(new EventEmitter(), { send() {}, setWindowOpenHandler() {}, mainFrame: { url: '' }, executeJavaScript: async () => false, isCurrentlyAudible: () => false }); Window.last = this; } show() {} hide() {} focus() {} setContentProtection() {} setMenuBarVisibility() {} loadFile() {} isDestroyed() { return !!this.over; } isVisible() { return false; } destroy() { this.over = true; this.emit('closed'); } }
  const ses = { cookies: Object.assign(new EventEmitter(), { set: async () => {}, get: async () => [] }) };
  start.where = () => [file, [0, uid]]; start.testing = true;
  const opening = start.start({ app: { getPath: () => path.join(d, 'ud'), commandLine: { hasSwitch: () => false } }, BrowserWindow: Window, ipcMain: { handle: (n, f) => { handlers[n] = f; }, on() {}, removeHandler() {} }, session: { fromPartition: () => ses, defaultSession: ses }, dialog: { showMessageBoxSync: () => assert.fail('nothing is asked') }, powerMonitor: power });
  assert.ok(await until(() => !!Window.last)); let box = Window.last;
  const act = (what, value) => handlers['foldbase:vault']({ sender: box.webContents, senderFrame: box.webContents.mainFrame }, what, value);
  assert.equal((await act('unlock', WORDS)).screen, 'open'); const app = await opening; assert.equal(app.on, true);
  const page = new Window(); let hangs = false;
  app.attach({ window: () => page, make() {}, typed: async () => {}, tabs() {}, origin: () => '', own: () => true, disks: async () => { said.push(v.state().open ? 'given back' : 'too late'); if (hangs) await new Promise(() => {}); }, disksNow: () => said.push('closed') });
  const again = async () => { said.length = 0; assert.ok(await until(() => !v.state().open)); app.show(); box = Window.last; assert.equal((await act('unlock', WORDS)).screen, 'open'); assert.equal(app.isOpen(), true); };

  app.show(); box = Window.last; await act('lock'); assert.ok(await until(() => said.includes('closed'))); assert.deepEqual(said, ['given back', 'closed'], '"Lock now": what changed goes in first, then it closes'); assert.equal(app.isOpen(), false);
  await again(); power.emit('lock-screen'); assert.ok(await until(() => said.includes('closed'))); assert.deepEqual(said, ['given back', 'closed']);
  await again(); const other = await connect(config); await other.ask('lock'); other.close(); assert.ok(await until(() => said.includes('closed')), 'another program of this login locked it'); assert.ok(!said.includes('given back'));
  await again(); ahead += 16 * 60_000; await v.tick(); assert.equal(v.state().open, false); await until(() => !app.isOpen()); await new Promise((r) => setTimeout(r, 300)); assert.deepEqual(said, [], 'idle: the person may be working on the disk; it closes on its own time');
  await again(); await stop(); assert.ok(await until(() => said.includes('closed')), 'the service went away');
  app.end();
});
