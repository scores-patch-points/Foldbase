// two-nodes.mjs: try reading from another node for real, between two processes or two machines.
//
// On the node that holds the data (it runs a mailbox that listens on this machine only; reach it from elsewhere by an SSH tunnel on the same port):
//   node tools/two-nodes.mjs host --dir DATA --video film.mp4 --db crm.sqlite [--port 8788]
// It writes DATA/join.txt, a link that lets another device into the space, and stays up.
// On the node that reads:
//   node tools/two-nodes.mjs read --join-file join.txt [--serve]
// It syncs the log, shows that neither file was copied, does lookups in the database and prints what crossed. With --serve it then stays up and prints
// the local address a video player can play from.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../app/engine.mjs';
import { serve as mailbox } from '../app/mailbox/mailbox.mjs';
import * as B from '../app/vendor/pharos/browser-store.mjs';
import * as N from '../app/net.mjs';
import { openDatabase } from '../app/sqlite-read.mjs';
import { serveRemoteFiles } from '../app/stream.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'app', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const [role, ...rest] = process.argv.slice(2), flags = {};
for (let i = 0; i < rest.length; i++) if (rest[i].startsWith('--')) flags[rest[i].slice(2)] = rest[i + 1] === undefined || rest[i + 1].startsWith('--') ? true : rest[++i];

let crossed = 0, objects = 0;   // everything the reading node receives from the other, the log included
const counted = (uri) => {
  const { base, token } = N.parseMailboxRoute(uri), c = N.mailboxCarrier(base, token);
  return { list: () => c.list(), putNew: (n, b) => c.putNew(n, b), get: async (n) => { const b = await c.get(n); if (b) { crossed += b.length; objects++; } return b; } };
};
const open = (extra) => openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra });
const mb = (n) => `${(n / 1e6).toFixed(2)} MB`;
const TYPES = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.sqlite': 'application/vnd.sqlite3' };

if (role === 'host') {
  const dir = path.resolve(flags.dir || 'node-data'), port = Number(flags.port || 8788), token = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  await mailbox({ datadir: path.join(dir, 'mailbox'), token, port, host: '127.0.0.1', private: true });
  const space = await open({}), link = await space.share({ routes: [`mailbox:http://127.0.0.1:${port}#${token}`] });
  const place = space.nodes().find((n) => n.kind === 'place').id;
  for (const file of [flags.video, flags.db].filter(Boolean)) {
    const bytes = new Uint8Array(fs.readFileSync(file)), hash = sha(bytes), type = TYPES[path.extname(file)] || 'application/octet-stream';
    space.blobs.put(hash, bytes, type);
    space.append('file+', { ws: 'w1', hash, name: path.basename(file), size: bytes.length, type });
    space.append('keep=', { hash, nodes: [place] });   // stored on the mailbox, not sent to other devices
  }
  for (let i = 0; i < 3; i++) await space.syncOnce();
  const left = space.fileProblems();
  if (left.length) throw new Error(`not stored: ${left.map((x) => `${x.name}: ${x.why}`).join('; ')}`);
  fs.writeFileSync(path.join(dir, 'join.txt'), link, { mode: 0o600 });
  console.log(`holding the data. join link in ${path.join(dir, 'join.txt')}; mailbox on 127.0.0.1:${port}`);
} else if (role === 'read') {
  let t = performance.now();
  const lap = () => { const ms = Math.round(performance.now() - t); t = performance.now(); return `${ms} ms`; };
  const join = flags['join-file'] ? fs.readFileSync(flags['join-file'], 'utf8').trim() : flags.join;
  const space = await open({ join, adapters: { mailbox: counted } });
  for (let i = 0; i < 2; i++) await space.syncOnce();
  const files = space.view().filter((e) => e.op === 'file+').map((e) => e.body);
  if (!files.length) throw new Error('nothing has arrived: is the other node up and reachable?');
  console.log(`synced the log: ${mb(crossed)} in ${lap()}`);
  for (const f of files) console.log(`  ${f.name}: ${mb(f.size)} on the other node, copy here: ${space.blobs.has(f.hash) ? 'YES' : 'no'}`);

  const dbFile = files.find((f) => f.type === TYPES['.sqlite']);
  if (dbFile) {
    const ask = async (what, work) => { const before = crossed, n = objects; t = performance.now(); const out = await work(); console.log(`${what}: ${out}\n  fetched ${mb(crossed - before)} in ${objects - n} objects, ${lap()}`); };
    let db;
    await ask('open the database', async () => { db = await openDatabase(await space.openRemoteFile(dbFile.hash)); return db.tables.join(', '); });
    await ask('customer 12345 with company and account rep', async () => {
      const c = await db.get('customers', 12345), co = await db.get('companies', c.company_id), rep = await db.get('reps', co.rep_id);
      return `${c.name}, ${co.name}, rep ${rep.name}`;
    });
    await ask('their orders, lines and products', async () => {
      const orders = await db.find('orders', 'customer_id', 12345); let lines = 0, total = 0;
      for (const o of orders) for (const l of await db.find('order_lines', 'order_id', o.id)) { await db.get('products', l.product_id); lines++; total += l.quantity * l.price; }
      return `${orders.length} orders, ${lines} lines, ${total.toFixed(2)} in all`;
    });
    await ask('another customer, same session', async () => `${(await db.get('customers', 222)).name}, ${(await db.find('activities', 'customer_id', 222)).length} activities`);
    console.log(`database pages walked: ${db.pagesRead()}; total fetched ${mb(crossed)} for a ${mb(dbFile.size)} database and a ${mb(files.reduce((s, f) => s + f.size, 0))} library`);
  }

  const video = files.find((f) => f.type.startsWith('video/'));
  if (video && flags.serve) {
    const local = await serveRemoteFiles(space, { port: Number(flags.local || 0) });
    console.log(`PLAY ${local.page(video.hash)}\nURL ${local.url(video.hash)}`);
    let said = crossed;
    setInterval(() => { if (crossed !== said) { said = crossed; console.log(`fetched so far ${mb(crossed)}`); } }, 1000);
  } else { space.close(); }
} else {
  console.log('usage: node tools/two-nodes.mjs host --dir D [--video F] [--db F] [--port N]\n       node tools/two-nodes.mjs read --join LINK [--serve] [--local PORT]');
}
