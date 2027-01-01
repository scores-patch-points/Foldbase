#!/usr/bin/env node
// local-bridge.mjs: a small server on THIS computer that puts a space's sealed pieces somewhere a page cannot reach, and speaks the mailbox calls the app already knows (as rclone-bridge.mjs does).
//   node app/local-bridge.mjs folder --dir ~/Sync/Foldbase [--port 8855] --cors https://foldbase.org        a folder that Syncthing, Dropbox, iCloud... keeps in step, or a stick
//   LOCAL_BRIDGE_SECRET=<from the app> node app/local-bridge.mjs ipfs [--api http://127.0.0.1:5001] [--port 8856] --cors https://foldbase.org
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { serveCarrier } from './carrier-http.mjs';
import { folderCarrier } from './folder-carrier.mjs';
import { ipfsCarrier } from './ipfs-carrier.mjs';

export async function startLocalBridge({ kind, dir, secret, api, word, circle, ...rest }) {
  if (kind !== 'folder' && kind !== 'ipfs') throw new Error('folder or ipfs');
  if (kind === 'folder' && !dir) throw new Error('--dir names the folder');
  const carrier = kind === 'folder' ? folderCarrier(dir) : ipfsCarrier({ secret, ...(api ? { api, word, circle, lookMs: 10_000 } : {}), log: rest.log });
  await carrier.list();   // said now, and not at the first sync, when it is not there
  return serveCarrier({ carrier, name: kind, place: kind, host: '127.0.0.1', ...rest, onClose: () => carrier.stop?.() });
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [kind, ...a] = process.argv.slice(2), opt = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  try {
    const b = await startLocalBridge({ kind, dir: opt('--dir') && path.resolve(opt('--dir').replace(/^~(?=\/|$)/, os.homedir())), secret: process.env.LOCAL_BRIDGE_SECRET, api: opt('--api'), token: process.env.LOCAL_BRIDGE_TOKEN || '', port: Number(opt('--port') || (kind === 'ipfs' ? 8856 : 8855)), cors: (opt('--cors') || '').split(','), log: (m) => console.error(String(m)) });   // regex-ok: a home folder
    console.log(`${kind} bridge on ${b.url}\nroute (keep it private; paste it in the app): ${b.route}`);
    const stop = () => b.close().then(() => process.exit(0)); process.on('SIGINT', stop); process.on('SIGTERM', stop);
  } catch (e) { console.error(`could not start: ${e.message}`); process.exit(1); }
}
