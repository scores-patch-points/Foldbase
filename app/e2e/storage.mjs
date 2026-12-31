// storage.mjs: the NAS card, in a browser, against a stand-in WebDAV server on this computer that lets the page in.   node app/e2e/storage.mjs   (SHOTS=<folder> keeps screenshots)
import http from 'node:http';
import { start, waitFor } from './devices.mjs';

const files = new Map(), dirs = new Set(['/']), auth = `Basic ${Buffer.from('me:app-password').toString('base64')}`;
const nas = http.createServer((req, res) => {
  const cors = { 'access-control-allow-origin': req.headers.origin || '*', 'access-control-allow-methods': 'PROPFIND, MKCOL, PUT, GET, HEAD, DELETE, OPTIONS', 'access-control-allow-headers': 'authorization, depth, content-type, if-none-match' };
  const send = (c, b = '') => { res.writeHead(c, cors); res.end(b); }, p = req.url, parent = p.replace(/[^/]+\/?$/, ''), chunks = [];
  req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    if (req.method === 'OPTIONS') return send(204);
    if (req.headers.authorization !== auth) return send(401);
    if (req.method === 'PROPFIND') return dirs.has(p) ? send(207, `<d:multistatus xmlns:d="DAV:">${[p, ...[...files.keys()].filter((k) => k.startsWith(p))].map((k) => `<d:response><d:href>${k}</d:href></d:response>`).join('')}</d:multistatus>`) : send(404);
    if (req.method === 'MKCOL') { if (dirs.has(p)) return send(405); dirs.add(p); return send(201); }
    if (req.method === 'GET') return files.has(p) ? send(200, files.get(p)) : send(404);
    if (req.method === 'PUT') { if (!dirs.has(parent)) return send(409); if (files.has(p) && req.headers['if-none-match'] === '*') return send(412); files.set(p, Buffer.concat(chunks)); return send(201); }
    if (req.method === 'DELETE') return send(files.delete(p) ? 204 : 404);
    send(405);
  });
});
await new Promise((r) => nas.listen(0, '127.0.0.1', r));
const folder = `http://127.0.0.1:${nas.address().port}/foldbase`;

let failed = 0; const ok = (name, pass, detail = '') => { if (!pass) failed++; console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };
const S = await start();
try {
  const a = await S.device(S.base, { name: 'mine', width: 390 }); await S.begin(a); await a.note('alpha note');
  await a.ev("goSection('profile'); setSec('backup'); 1");
  const card = () => a.ev('document.getElementById("storage")?.innerText.replace(/\\n+/g, " / ") || ""');
  await waitFor('the card', async () => (await card()).includes('NAS'));
  ok('before: a NAS can be added, IPFS says where it works', /Address/.test(await card()) && /Desktop app only/.test(await card()), await card());
  const add = async (password) => { await a.ev('window.__said.length = 0; nasAdd(); 1'); await a.type('.whover input', folder, 'me', password); };
  await add('wrong');
  const said = await waitFor('why not', () => a.ev('window.__said.join(" ")'));
  ok('a wrong password adds nothing and says why', /refused/.test(said) && !(await a.ev('ENGINE.routeList().some((r) => r.uri.startsWith("webdav:"))')), said);
  await add('app-password');
  await waitFor('sealed pieces on the NAS', async () => { await a.ev('ENGINE.syncOnce().then(() => 1)'); return files.size > 0; }, 90000);
  await a.ev('render(); 1');
  await waitFor('working', async () => /NAS at [^/]+ \/ Working/.test(await card()), 60000);
  ok('it says it is working', true, await card());
  ok('only locked bytes are there', !Buffer.concat([...files.values()]).includes('alpha note'));
  await a.ev('document.getElementById("storage").scrollIntoView(); 1'); await a.shot('storage');
  await a.ev('window.confirm = () => true; stoDrop(ENGINE.routeList().findIndex((r) => r.uri.startsWith("webdav:"))); 1');
  await waitFor('gone', () => a.ev('!ENGINE.routeList().some((r) => r.uri.startsWith("webdav:"))'));
  ok('and can be disconnected', true);
  // the desktop app's part, stood in for: what it found is shown as a list, and one opens
  await a.ev(`window.__opened = []; window.foldbaseHost = { places: { find: async () => ({ servers: [{ name: 'Office box', host: 'office.local.', offers: [{ kind: 'smb', port: 445 }, { kind: 'webdavs', port: 5006 }] }, { name: '<img src=x onerror=1>', host: 'b.local.', offers: [{ kind: 'nfs', port: 2049 }] }] }), open: async (h, k) => (window.__opened.push(k + ' ' + h), {}), add: async () => null } }; render(); 1`);
  ok('the card offers the network in the app', /Network/.test(await card()), await card());
  await a.ev('netOpen(); 1');
  await waitFor('the list', () => a.ev('!!document.getElementById("netlist")'));
  ok('names are shown as text', !(await a.ev('!!document.querySelector("#netlist img")')));
  await a.shot('network');
  await a.ev('netPick(0); 1'); await a.ev('netMount(0); 1');
  ok('Open hands it to the file window', (await a.ev('window.__opened.join()')) === 'smb office.local.');
  await a.ev('netDav(0); 1');
  ok('WebDAV comes with its address filled in', (await waitFor('the form', () => a.ev('document.querySelector(".whover input")?.value || ""'))) === 'https://office.local:5006/');
} catch (e) { failed++; console.log('FAIL ' + e.message + ' | ' + S.errors.slice(0, 3).join(' | ').slice(0, 600)); }
finally { await S.stop(); nas.closeAllConnections(); nas.close(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }
