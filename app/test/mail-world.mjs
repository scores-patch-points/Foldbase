// A stand-in for SEVERAL Gmail accounts at once, so that mail can go from one to another (maildrop.mjs). One server, one address; who is calling, and with what permission, comes from the token:
// "Bearer <address>|send" or "Bearer <address>|modify". It follows what Google documents, and nothing that was measured:
//   - a send-only token may call messages.send and nothing else (Google: "send messages only. No read or modify privileges on mailbox")
//   - messages.send delivers to the mailbox of the address, whatever follows a plus in it, into the inbox (or the spam folder, if the test says the message is spam), and keeps a copy in the sender's Sent
//   - messages.insert puts a message into the caller's own mailbox with the labels it names, nothing delivered
//   - threads.list takes labelIds (all must match), q (here only subject:"..."), includeSpamTrash (SPAM and TRASH are left out without it), and pages; each message is its own thread
//   - an id belongs to one mailbox: another account's token cannot read, change or trash it
import http from 'node:http';

const preview = (text, n) => text.replace(/\s+/g, ' ').trim().slice(0, n);   // regex-ok: whitespace of a test stand-in's preview
const entities = (s) => s.replace(/&/g, '&amp;').replace(/'/g, '&#39;');
const fromB64url = (s) => Buffer.from(s.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('latin1');
const header = (raw, name) => { const top = raw.slice(0, raw.indexOf('\r\n\r\n')); const l = top.split('\r\n').find((x) => x.toLowerCase().startsWith(`${name.toLowerCase()}: `)); return l ? l.slice(name.length + 2) : ''; };
const textOf = (raw) => (/Content-Type: text\/plain; charset=utf-8\r\n\r\n([\s\S]*?)\r\n\r\n/.exec(raw) || [])[1] || '';   // regex-ok: the text part of a message this test wrote
const baseOf = (addr) => { const m = /<?([^<>\s@+]+)(?:\+[^<>\s@]*)?@([^<>\s@]+)>?/.exec(addr); if (!m) return null; let [, local, domain] = m; domain = domain.toLowerCase(); if (domain === 'gmail.com' || domain === 'googlemail.com') local = local.replaceAll('.', ''); return `${local.toLowerCase()}@${domain}`; };   // regex-ok: an address in a test

export function mailWorld({ previewLen = 100, page = 100 } = {}) {
  const boxes = new Map(), calls = [], bounced = []; let serial = 0, clock = 0; const spam = { if: null };
  const box = (address) => { const k = baseOf(address); if (!boxes.has(k)) boxes.set(k, { address: k, messages: [], labels: [] }); return boxes.get(k); };
  const put = (b, raw, labelIds) => { const m = { id: `m${++serial}`, raw, labelIds: new Set(labelIds), at: ++clock, trashed: false }; b.messages.push(m); return m; };
  const server = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x'), p = u.pathname.replace('/gmail/v1/users/me', ''), body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
      const send = (status, o) => { calls[calls.length - 1].status = status; res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o || {})); };
      const m0 = /^Bearer (.+)\|(send|modify)$/.exec(req.headers.authorization || ''); calls.push({ who: m0 && m0[1], scope: m0 && m0[2], method: req.method, path: p, q: [...u.searchParams.keys()].join(',') });
      if (!m0) return send(401, {});
      const who = baseOf(m0[1]), scope = m0[2], b = box(who), isSend = req.method === 'POST' && p === '/messages/send'; if (isSend && body) calls[calls.length - 1].to = header(fromB64url(body.raw), 'To');
      if (scope === 'send' && !isSend) return send(403, { error: 'insufficient authentication scopes' });
      if (req.method === 'GET' && p === '/profile') return send(200, { emailAddress: who });
      if (req.method === 'GET' && p === '/labels') return send(200, { labels: b.labels.map((l) => ({ id: l.id, name: l.name })) });
      if (req.method === 'POST' && p === '/labels') { const l = { id: `Label_${b.labels.length + 1}`, ...body }; b.labels.push(l); return send(200, { id: l.id, name: l.name }); }
      if (req.method === 'POST' && p === '/messages') { const m = put(b, body.raw, body.labelIds || []); return send(200, { id: m.id, threadId: m.id }); }
      if (isSend) {
        const raw = fromB64url(body.raw), to = header(raw, 'To'); const target = baseOf(to);
        if (!target || !boxes.has(target)) { bounced.push({ from: who, to }); }
        else { const flagged = spam.if && spam.if(raw, to); put(boxes.get(target), body.raw, flagged ? ['SPAM'] : ['INBOX', 'UNREAD']); }
        const copy = put(b, body.raw, ['SENT']); return send(200, { id: copy.id, threadId: copy.id });
      }
      if (req.method === 'GET' && p === '/threads') {
        const want = (u.searchParams.get('labelIds') || '').split(',').filter(Boolean), inc = u.searchParams.get('includeSpamTrash') === 'true', subj = /subject:"([^"]*)"/.exec(u.searchParams.get('q') || '');   // regex-ok: a test stand-in's query
        const named = (id) => (id.startsWith('Label_') ? id : id), mine = b.messages.filter((m) => !m.trashed && want.every((l) => m.labelIds.has(named(l))) && (inc || (!m.labelIds.has('SPAM') && !m.labelIds.has('TRASH'))) && (!subj || header(fromB64url(m.raw), 'Subject').toLowerCase().includes(subj[1].toLowerCase()))).reverse();
        const from = Number(u.searchParams.get('pageToken') || 0), n = Math.min(Number(u.searchParams.get('maxResults') || page), page);
        return send(200, { threads: mine.slice(from, from + n).map((m) => ({ id: m.id, snippet: entities(preview(textOf(fromB64url(m.raw)), previewLen)) })), nextPageToken: from + n < mine.length ? String(from + n) : undefined });
      }
      const one = /^\/messages\/(\w+)(\/trash|\/modify)?$/.exec(p);   // regex-ok: a test stand-in's route
      if (one) {
        const m = b.messages.find((x) => x.id === one[1] && !x.trashed);
        if (!m) return send(404, {});
        if (req.method === 'GET') { const raw = fromB64url(m.raw); return send(200, u.searchParams.get('format') === 'metadata' ? { id: m.id, payload: { headers: u.searchParams.getAll('metadataHeaders').map((h) => ({ name: h, value: header(raw, h) })) } } : { id: m.id, raw: m.raw }); }
        if (one[2] === '/trash') { m.trashed = true; return send(200, {}); }
        if (one[2] === '/modify') { for (const l of body.removeLabelIds || []) m.labelIds.delete(l); for (const l of body.addLabelIds || []) m.labelIds.add(l); return send(200, { id: m.id }); }
      }
      send(404, {});
    });
  });
  return {
    server, calls, bounced, spam, token: (address, scope = 'modify') => `${address}|${scope}`, box,
    inbox: (address) => box(address).messages.filter((m) => !m.trashed && m.labelIds.has('INBOX')),
    sent: (address) => box(address).messages.filter((m) => m.labelIds.has('SENT')),
    inLabel: (address, id = 'Label_1') => box(address).messages.filter((m) => !m.trashed && m.labelIds.has(id)),
    plain: (address) => box(address).messages.map((m) => fromB64url(m.raw)).join(''),
    raw: (m) => fromB64url(m.raw), header,
  };
}
