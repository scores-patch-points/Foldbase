// Stand-ins for three mail providers' calls, so one conformance suite (mailstore.test.mjs) can hold every adapter to the same behaviour. None is the real service:
// they keep what they are sent, order it newest first, preview its text, page it, and can be made busy or made to fail the first shard.
import http from 'node:http';

const preview = (text, n) => text.replace(/\s+/g, ' ').trim().slice(0, n);   // regex-ok: whitespace of a test stand-in's preview
const entities = (s) => s.replace(/&/g, '&amp;').replace(/'/g, '&#39;');
const readBody = (req) => new Promise((res) => { const c = []; req.on('data', (x) => c.push(x)); req.on('end', () => res(Buffer.concat(c))); });
const serve = (handler, latency = { ms: 0 }) => { const server = http.createServer(async (req, res) => { const body = await readBody(req); if (latency.ms) await new Promise((r) => setTimeout(r, latency.ms)); const send = (status, o, type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(typeof o === 'string' || Buffer.isBuffer(o) ? o : JSON.stringify(o)); }; if (req.headers.authorization !== 'Bearer ok') return send(401, {}); await handler(req, body, send, new URL(req.url, `http://${req.headers.host}`)); }); return server; };
const flakyFor = () => ({ fail429: 0, failShard0: 0 });
const slow = () => ({ ms: 0 });   // g.latency.ms = 120 makes every call take that long, as a real mailbox over the internet does
const textBetween = (raw) => (/Content-Type: text\/plain; charset=utf-8\r\n\r\n([\s\S]*?)\r\n\r\n/.exec(raw) || [])[1] || '';   // regex-ok: the text part of a message this test wrote

export function gmail({ page = 500, previewLen = 100, email = `person-${Math.random().toString(36).slice(2, 10)}@example.invalid` } = {}) {
  const labels = [], messages = [], flaky = flakyFor(), stats = { pages: 0, reads: 0 }; let serial = 0;   // an id is never given twice, even after a delete
  const latency = slow(), server = serve(async (req, body, send, u) => {
    if (flaky.fail429 > 0) { flaky.fail429--; return send(429, {}); }
    const p = u.pathname.replace('/gmail/v1/users/me', ''), j = body.length ? JSON.parse(body.toString()) : null;
    if (req.method === 'GET' && p === '/profile') return send(200, { emailAddress: email });
    if (req.method === 'GET' && p === '/labels') return send(200, { labels: labels.map((l) => ({ id: l.id, name: l.name })) });
    if (req.method === 'POST' && p === '/labels') { const l = { id: `Label_${labels.length + 1}`, ...j }; labels.push(l); return send(200, { id: l.id, name: l.name }); }
    if (req.method === 'POST' && p === '/messages') {
      const raw = Buffer.from(j.raw.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1');
      if (flaky.failShard0 > 0 && /X-Foldbase: 1 \S+ 0\//.test(raw)) { flaky.failShard0--; return send(400, {}); }   // regex-ok: a test stand-in reading its own header
      const m = { id: `m${++serial}`, folder: j.labelIds.join(','), raw: j.raw, text: textBetween(raw), n: serial }; messages.push(m); return send(200, { id: m.id, threadId: m.id });
    }
    if (req.method === 'GET' && p === '/threads') {
      stats.pages++; const mine = messages.filter((m) => m.folder === u.searchParams.get('labelIds')).reverse(), from = Number(u.searchParams.get('pageToken') || 0);
      return send(200, { threads: mine.slice(from, from + page).map((m) => ({ id: m.id, snippet: entities(preview(m.text, previewLen)) })), nextPageToken: from + page < mine.length ? String(from + page) : undefined });
    }
    const one = /^\/messages\/(\w+)(\/trash)?$/.exec(p);   // regex-ok: a test stand-in's route
    if (one && req.method === 'GET') { stats.reads++; const m = messages.find((x) => x.id === one[1]); return m ? send(200, { id: m.id, raw: m.raw }) : send(404, {}); }
    if (one && one[2]) { const i = messages.findIndex((x) => x.id === one[1]); if (i >= 0) messages.splice(i, 1); return send(200, {}); }
    send(404, {});
  }, latency);
  const plain = () => messages.map((m) => Buffer.from(m.raw.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1')).join('');
  const tamper = (i) => { const raw = Buffer.from(messages[i].raw.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1').replace('filename="locked.bin"\r\n\r\n', (m) => `${m}AAAA`); messages[i].raw = Buffer.from(raw, 'latin1').toString('base64').replaceAll('+', '-').replaceAll('/', '_'); };
  return { latency, server, messages, flaky, stats, plain, tamper, hiddenOnly: () => messages.every((m) => m.folder === 'Label_1') && labels[0].labelListVisibility === 'labelHide' };
}

export function graph({ page = 100, previewLen = 255, archive = false } = {}) {
  const box = Math.random().toString(36).slice(2, 8);   // a folder's id is not the same in any other mailbox
  const folders = [], messages = [], flaky = flakyFor(), stats = { pages: 0, reads: 0 }; let clock = 0, serial = 0;   // an id is never given twice, even after a delete
  const latency = slow(), server = serve(async (req, body, send, u) => {
    if (flaky.fail429 > 0) { flaky.fail429--; return send(429, {}); }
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
  return { latency, server, messages, flaky, stats, folders, plain: () => messages.map((m) => `${m.text}${Buffer.from(m.bytes, 'base64').toString('latin1')}`).join(''), tamper: (i) => { messages[i].bytes = Buffer.from('AAAA' + Buffer.from(messages[i].bytes, 'base64').toString('latin1'), 'latin1').toString('base64'); }, hiddenOnly: () => folders.length === 1 && messages.every((m) => m.folder === folders[0].id) };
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
