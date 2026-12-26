// Stand-ins for two mail providers' calls, so one conformance suite (mailstore.test.mjs) can hold every adapter to the same behaviour. None is the real service:
// they keep what they are sent, order it newest first, preview its text, page it, and can be made busy or made to fail the first shard.
import http from 'node:http';

const preview = (text, n) => text.replace(/\s+/g, ' ').trim().slice(0, n);   // regex-ok: whitespace of a test stand-in's preview
const entities = (s) => s.replace(/&/g, '&amp;').replace(/'/g, '&#39;');
const readBody = (req) => new Promise((res) => { const c = []; req.on('data', (x) => c.push(x)); req.on('end', () => res(Buffer.concat(c))); });
const serve = (handler, latency = { ms: 0 }) => { const server = http.createServer(async (req, res) => { const body = await readBody(req); if (latency.ms) await new Promise((r) => setTimeout(r, latency.ms)); const send = (status, o, type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(typeof o === 'string' || Buffer.isBuffer(o) ? o : JSON.stringify(o)); }; const open = String(req.url).startsWith('/dl/'); if (!open && req.headers.authorization !== 'Bearer ok') return send(401, {}); await handler(req, body, send, new URL(req.url, `http://${req.headers.host}`)); }); return server; };   // /dl/: a OneDrive download address carries its own right to be read
const flakyFor = () => ({ fail429: 0, failShard0: 0 });
const slow = () => ({ ms: 0 });   // g.latency.ms = 120 makes every call take that long, as a real mailbox over the internet does
const textBetween = (raw) => (/Content-Type: text\/plain; charset=utf-8\r\n\r\n([\s\S]*?)\r\n\r\n/.exec(raw) || [])[1] || '';   // regex-ok: the text part of a message this test wrote

export function graph({ page = 100, previewLen = 255, archive = false } = {}) {
  const box = Math.random().toString(36).slice(2, 8);   // a folder's id is not the same in any other mailbox
  const folders = [], messages = [], flaky = flakyFor(), stats = { pages: 0, reads: 0 }; let clock = 0, serial = 0;   // an id is never given twice, even after a delete
  const drive = new Map();   // the app's own folder in OneDrive: name -> bytes
  const latency = slow(), server = serve(async (req, body, send, u) => {
    if (flaky.fail429 > 0) { flaky.fail429--; return send(429, {}); }
    if (u.pathname.startsWith('/dl/')) { const n = decodeURIComponent(u.pathname.slice(4)); return drive.has(n) ? send(200, drive.get(n), 'application/octet-stream') : send(404, {}); }
    if (u.pathname.startsWith('/v1.0/me/drive/special/approot')) {
      const rest = u.pathname.slice('/v1.0/me/drive/special/approot'.length);
      if (rest === '/children') return send(200, { value: [...drive.keys()].map((name) => ({ name })) });
      const content = rest.endsWith(':/content'), name = decodeURIComponent(rest.slice(2, content ? -':/content'.length : undefined));
      if (req.method === 'PUT' && content) { if (drive.has(name)) return send(409, { error: { code: 'nameAlreadyExists' } }); drive.set(name, body); return send(201, { name }); }
      return drive.has(name) ? send(200, { name, '@microsoft.graph.downloadUrl': `${u.origin}/dl/${encodeURIComponent(name)}` }) : send(404, {});
    }
    const p = u.pathname.replace('/v1.0', ''), j = body.length ? JSON.parse(body.toString()) : null, wanted = /displayName eq '([^']*)'/.exec(u.searchParams.get('$filter') || '');   // regex-ok: a test stand-in's filter
    if (p === '/me/mailFolders/archive/childFolders') {
      if (!archive) return send(404, { error: { code: 'ErrorItemNotFound' } });
      if (req.method === 'GET') return send(200, { value: folders.filter((f) => f.parent === 'archive' && (!wanted || f.displayName === wanted[1])) });
      const f = { id: `F${box}${folders.length + 1}`, displayName: j.displayName, parent: 'archive' }; folders.push(f); return send(201, f);
    }
    if (p === '/me/mailFolders') {
      if (req.method === 'GET') return send(200, { value: folders.filter((f) => !f.parent && (!wanted || f.displayName === wanted[1])) });
      const f = { id: `F${box}${folders.length + 1}`, displayName: j.displayName, parent: null }; folders.push(f); return send(201, f);
    }
    const inFolder = /^\/me\/mailFolders\/(\w+)\/messages$/.exec(p);   // regex-ok: a test stand-in's route
    if (inFolder && req.method === 'POST') {
      const text = j.body.content, first = text.split('\n')[0];
      if (flaky.failShard0 > 0 && /\s0\/\d+$/.test(first)) { flaky.failShard0--; return send(400, {}); }   // regex-ok: a test stand-in reading its own marker
      const m = { id: `M${++serial}`, folder: inFolder[1], text, bytes: j.attachments[0].contentBytes, at: ++clock }; messages.push(m); return send(201, { id: m.id });
    }
    if (inFolder && req.method === 'GET') {
      stats.pages++; const mine = messages.filter((m) => m.folder === inFolder[1]).sort((a, b) => b.at - a.at), from = Number(u.searchParams.get('$skiptoken') || 0), top = Math.min(Number(u.searchParams.get('$top') || page), page);
      return send(200, { value: mine.slice(from, from + top).map((m) => ({ id: m.id, bodyPreview: preview(m.text, previewLen) })), ...(from + top < mine.length ? { '@odata.nextLink': `${u.origin}/v1.0${p}?$skiptoken=${from + top}` } : {}) });
    }
    const one = /^\/me\/messages\/(\w+)$/.exec(p);   // regex-ok: a test stand-in's route
    if (one && req.method === 'GET') { stats.reads++; const m = messages.find((x) => x.id === one[1]); return m ? send(200, { id: m.id, body: { content: m.text }, attachments: [{ contentBytes: m.bytes }] }) : send(404, {}); }
    if (one && req.method === 'DELETE') { const i = messages.findIndex((x) => x.id === one[1]); if (i >= 0) messages.splice(i, 1); return send(204, ''); }
    send(404, {});
  }, latency);
  return { latency, server, messages, drive, flaky, stats, folders, plain: () => messages.map((m) => `${m.text}${Buffer.from(m.bytes, 'base64').toString('latin1')}`).join(''), tamper: (i) => { messages[i].bytes = Buffer.from('AAAA' + Buffer.from(messages[i].bytes, 'base64').toString('latin1'), 'latin1').toString('base64'); }, hiddenOnly: () => folders.length === 1 && messages.every((m) => m.folder === folders[0].id) };
}

export function jmap({ previewLen = 256, evil = false } = {}) {
  const acct = `A${Math.random().toString(36).slice(2, 8)}`;   // an account id is not the same on any other account
  const mailboxes = [], messages = [], blobs = new Map(), flaky = flakyFor(), stats = { pages: 0, reads: 0 }; let clock = 0, serial = 0;   // an id is never given twice, even after a delete
  const latency = slow(), server = serve(async (req, body, send, u) => {
    if (flaky.fail429 > 0) { flaky.fail429--; return send(429, {}); }
    const o = u.origin;
    if (u.pathname === '/jmap/session') return send(200, { apiUrl: evil ? 'https://evil.example/jmap/api' : `${o}/jmap/api`, uploadUrl: `${o}/jmap/upload/{accountId}`, downloadUrl: `${o}/jmap/download/{accountId}/{blobId}/{name}?accept={type}`, primaryAccounts: { 'urn:ietf:params:jmap:mail': acct } });
    if (u.pathname === `/jmap/upload/${acct}`) { const id = `B${blobs.size + 1}`; blobs.set(id, body.toString('latin1')); return send(201, { blobId: id }); }
    const dl = new RegExp(`^/jmap/download/${acct}/(\\w+)/`).exec(u.pathname);   // regex-ok: a test stand-in's route
    if (dl) stats.reads++;
    if (dl) return blobs.has(dl[1]) ? send(200, Buffer.from(blobs.get(dl[1]), 'latin1'), 'message/rfc822') : send(404, {});
    if (u.pathname !== '/jmap/api') return send(404, {});
    const calls = JSON.parse(body.toString()).methodCalls, out = [];
    for (const [name, a, id] of calls) {
      if (name === 'Mailbox/get') out.push([name, { list: mailboxes }, id]);
      else if (name === 'Mailbox/set') { const k = Object.keys(a.create)[0], m = { id: `X${mailboxes.length + 1}`, name: a.create[k].name, parentId: a.create[k].parentId, role: null }; mailboxes.push(m); out.push([name, { created: { [k]: { id: m.id } } }, id]); }
      else if (name === 'Email/import') {
        const k = Object.keys(a.emails)[0], e = a.emails[k], raw = blobs.get(e.blobId);
        if (flaky.failShard0 > 0 && /X-Foldbase: 1 \S+ 0\//.test(raw)) { flaky.failShard0--; out.push(['error', { type: 'serverFail' }, id]); continue; }   // regex-ok: a test stand-in reading its own header
        const m = { id: `E${++serial}`, mailboxIds: e.mailboxIds, blobId: e.blobId, text: textBetween(raw), at: ++clock }; messages.push(m); out.push([name, { created: { [k]: { id: m.id } } }, id]);
      }
      else if (name === 'Email/query') {
        stats.pages++; const mine = messages.filter((m) => m.mailboxIds[a.filter.inMailbox]).sort((x, y) => y.at - x.at); out.push([name, { ids: mine.slice(a.position, a.position + a.limit).map((m) => m.id) }, id]);
      }
      else if (name === 'Email/get') {
        const ids = a.ids || out.find((r) => r[2] === a['#ids'].resultOf)[1].ids;
        out.push([name, { list: ids.map((i) => messages.find((m) => m.id === i)).filter(Boolean).map((m) => ({ id: m.id, blobId: m.blobId, preview: preview(m.text, previewLen) })) }, id]);
      }
      else if (name === 'Email/set') { for (const d of a.destroy || []) { const i = messages.findIndex((m) => m.id === d); if (i >= 0) messages.splice(i, 1); } out.push([name, { destroyed: a.destroy }, id]); }
    }
    send(200, { methodResponses: out });
  }, latency);
  return { latency, server, messages, flaky, stats, mailboxes, plain: () => [...blobs.values()].join(''), tamper: (i) => { const b = messages[i].blobId; blobs.set(b, blobs.get(b).replace('filename="locked.bin"\r\n\r\n', (m) => `${m}AAAA`)); }, hiddenOnly: () => mailboxes.length === 1 && messages.every((m) => m.mailboxIds[mailboxes[0].id]) };
}

// ---- Gmail, over IMAP (gmail-store.mjs): folders, numbers that only grow, a trash that is found by its mark and not by its name, and a delete that only takes the label off ----
import net from 'node:net';
export function gmailImap({ trash = 'Papierkorb', pass = 'abcdefghijklmnop', quota = [1000, 15 * 1024 * 1024], login = null, tokens = null } = {}) {
  const boxes = new Map([['INBOX', []], [`[Gmail]/${trash}`, []]]), stats = { pages: 0, reads: 0, logins: 0, said: [] }, flaky = { failShard0: 0, fail429: 0, cutAfterAppend: 0 }; let uid = 0;
  const TRASH = `[Gmail]/${trash}`, inFolders = () => [...boxes].filter(([n]) => n.startsWith('Foldbase')).flatMap(([, m]) => m), head = (raw) => raw.slice(0, raw.indexOf('\r\n\r\n'));
  const g = { boxes, stats, flaky, quota, login, TRASH, get messages() { return inFolders().map((m) => ({ ...m, text: (/fb:[^\r]*/.exec(m.raw) || [''])[0] })); }, trash: () => boxes.get(TRASH),   // regex-ok: a test stand-in reading our own mark
    hiddenOnly: () => inFolders().length > 0 && boxes.get('INBOX').length === 0, plain: () => [...boxes.values()].flat().map((m) => m.raw).join(''),
    tamper: (i) => { const m = inFolders()[i]; m.raw = m.raw.replace('filename="locked.bin"\r\n\r\n', 'filename="locked.bin"\r\n\r\nAAAA'); },
    file: (box, raw) => { if (!boxes.has(box)) boxes.set(box, []); boxes.get(box).push({ uid: ++uid, raw }); } };
  g.server = net.createServer((c) => {
    let held = Buffer.alloc(0), literal = null, box = null, signed = false; const say = (s) => c.write(Buffer.from(s, 'latin1'));
    c.on('error', () => {}); say('* OK Gimap ready\r\n');
    const list = () => boxes.get(box) || [], header = (raw, names) => `${head(raw).split('\r\n').filter((l) => names.includes(l.split(':')[0].toUpperCase())).map((l) => `${l}\r\n`).join('')}\r\n`;
    const act = (line, body) => {
      const [t, ...rest] = line.split(' '), cmd = rest.join(' '); stats.said.push(cmd); let m;
      const ok = (more = '') => say(`${t} OK ${more}\r\n`), no = (w) => say(`${t} NO ${w}\r\n`);
      if ((m = /^AUTHENTICATE XOAUTH2 (\S+)$/.exec(cmd))) { stats.logins++; const got = /auth=Bearer ([^\u0001]+)/.exec(Buffer.from(m[1], 'base64').toString()); if (!tokens || !got || !tokens.has(got[1])) return no('[AUTHENTICATIONFAILED] Invalid credentials'); signed = true; return ok(); }   // regex-ok: a test stand-in
      if ((m = /^LOGIN "([^"]*)" "([^"]*)"/.exec(cmd))) { stats.logins++; if (g.login) return no(g.login); if (m[2] !== pass) return no('[AUTHENTICATIONFAILED] Invalid credentials (Failure)'); signed = true; return ok(); }
      if (!signed) return no('not signed in');
      if (flaky.fail429 > 0) { flaky.fail429--; return c.destroy(); }
      if ((m = /^SELECT "([^"]*)"/.exec(cmd))) { if (!boxes.has(m[1])) return no('[NONEXISTENT] Unknown Mailbox'); box = m[1]; return say(`* ${list().length} EXISTS\r\n* OK [UIDVALIDITY 7]\r\n${t} OK [READ-WRITE]\r\n`); }
      if ((m = /^CREATE "([^"]*)"/.exec(cmd))) { if (boxes.has(m[1])) return no('[ALREADYEXISTS]'); boxes.set(m[1], []); return ok(); }
      if (cmd.startsWith('LIST')) return say(`* LIST (\\HasNoChildren) "/" "INBOX"\r\n* LIST (\\HasNoChildren \\Trash) "/" "${TRASH}"\r\n${t} OK\r\n`);
      if (cmd.startsWith('GETQUOTAROOT')) return say(`* QUOTAROOT "INBOX" ""\r\n* QUOTA "" (STORAGE ${g.quota.join(' ')})\r\n${t} OK\r\n`);
      if ((m = /^APPEND "([^"]*)"/.exec(cmd))) {
        const raw = body.toString('latin1'); if (flaky.failShard0 > 0 && /X-Foldbase: 1 \S+ 0\//.test(raw)) { flaky.failShard0--; return no('[UNAVAILABLE]'); }   // regex-ok: a test stand-in reading its own header
        if (!boxes.has(m[1])) return no('[TRYCREATE]'); g.file(m[1], raw); if (flaky.cutAfterAppend > 0) { flaky.cutAfterAppend--; return c.destroy(); } return ok(`[APPENDUID 7 ${uid}] (Success)`);
      }
      if ((m = /^FETCH (\d+):(\d+) \(UID BODY\.PEEK\[HEADER\.FIELDS \(([^)]*)\)\]\)/.exec(cmd))) { stats.pages++; let out = ''; list().forEach((x, i) => { if (i + 1 < m[1] || i + 1 > m[2]) return; const h = header(x.raw, m[3].split(' ')); out += `* ${i + 1} FETCH (UID ${x.uid} BODY[HEADER.FIELDS (${m[3]})] {${h.length}}\r\n${h})\r\n`; }); return say(`${out}${t} OK\r\n`); }
      if ((m = /^UID FETCH (\d+) \(BODY\.PEEK\[\]\)/.exec(cmd))) { stats.reads++; const x = list().find((y) => y.uid === Number(m[1])); return say(`${x ? `* 1 FETCH (UID ${x.uid} BODY[] {${x.raw.length}}\r\n${x.raw})\r\n` : ''}${t} OK\r\n`); }
      if ((m = /^UID MOVE (\d+) "([^"]*)"/.exec(cmd))) { const l = list(), i = l.findIndex((y) => y.uid === Number(m[1])); if (i < 0) return ok(); const [x] = l.splice(i, 1), was = x.uid; x.uid = ++uid; boxes.get(m[2]).push(x); return say(`* OK [COPYUID 9 ${was} ${x.uid}] (Success)\r\n${t} OK\r\n`); }
      if ((m = /^UID STORE (\d+) \+FLAGS/.exec(cmd))) { const x = list().find((y) => y.uid === Number(m[1])); if (x) x.gone = true; return ok(); }
      if ((m = /^UID EXPUNGE (\d+)/.exec(cmd))) { const l = list(), i = l.findIndex((y) => y.uid === Number(m[1]) && y.gone); if (i >= 0) l.splice(i, 1); return ok(); }
      say(`${t} BAD Unknown command\r\n`);
    };
    c.on('data', (d) => {
      held = Buffer.concat([held, d]);
      for (;;) {
        if (literal) { if (held.length < literal.n + 2) return; const body = held.subarray(0, literal.n), line = literal.line; held = held.subarray(literal.n + 2); literal = null; act(line, body); continue; }
        const i = held.indexOf('\r\n'); if (i < 0) return; const line = held.subarray(0, i).toString('latin1'); held = held.subarray(i + 2);
        const m = /^(.*) \{(\d+)\}$/.exec(line); if (m) { literal = { line: m[1], n: Number(m[2]) }; say('+ go ahead\r\n'); continue; }   // regex-ok: IMAP literal
        act(line);
      }
    });
  });
  g.server.closeAllConnections = () => {};   // as an http server has
  g.dial = (port) => async (take, over) => new Promise((resolve, reject) => { const s = net.connect(port, '127.0.0.1', () => resolve({ send: (b) => s.write(b), close: () => s.destroy() })); s.unref(); s.on('data', (d) => take(new Uint8Array(d))); s.on('error', (e) => { reject(e); over(); }); s.on('close', over); });
  return g;
}
