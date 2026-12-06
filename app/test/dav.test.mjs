// Calendars and contacts over CalDAV/CardDAV, against a small fake server on this machine: discovery, reading events and contacts (with time zones,
// all-day events and folded lines), writing a new event and contact without overwriting, and refusing to follow the server to another address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { dav, parseEvents, parseContact, buildEvent } from '../dav.mjs';

const ICS = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}END:VCALENDAR\r\n`;
const EV1 = ICS('BEGIN:VEVENT\r\nUID:e1\r\nDTSTART;TZID=America/New_York:20261215T090000\r\nDTEND;TZID=America/New_York:20261215T100000\r\nSUMMARY:Stand\\, up\r\nLOCATION:Room\r\n  4\r\nRRULE:FREQ=WEEKLY\r\nEND:VEVENT\r\n');
const EV2 = ICS('BEGIN:VEVENT\r\nUID:e2\r\nDTSTART;VALUE=DATE:20261224\r\nSUMMARY:Holiday\r\nBEGIN:VALARM\r\nSUMMARY:not me\r\nEND:VALARM\r\nEND:VEVENT\r\n');
const VCF = 'BEGIN:VCARD\r\nVERSION:3.0\r\nUID:c1\r\nFN:Ada Lovelace\r\nEMAIL;TYPE=work:Ada@Example.org\r\nTEL:+44 20 0000\r\nORG:Analytical;Engines\r\nEND:VCARD\r\n';
const wrap = (rs) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:card="urn:ietf:params:xml:ns:carddav">${rs}</d:multistatus>`;
const resp = (href, props) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;

function server(state) {
  return new Promise((res) => { const s = http.createServer(async (req, rsp) => {
    const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks).toString(); state.seen.push(`${req.method} ${req.url} ${req.headers.authorization === 'Basic ' + Buffer.from('me:app-pass').toString('base64') ? 'ok' : 'NOAUTH'}`);
    if (!/^Basic /.test(req.headers.authorization || '') || req.headers.authorization !== 'Basic ' + Buffer.from('me:app-pass').toString('base64')) { rsp.writeHead(401); return rsp.end(); }
    const send = (code, xml) => { rsp.writeHead(code, { 'content-type': 'application/xml' }); rsp.end(xml); };
    if (req.method === 'PROPFIND' && req.url === '/') return send(207, wrap(resp('/', '<d:current-user-principal><d:href>/principals/me/</d:href></d:current-user-principal>')));
    if (req.method === 'PROPFIND' && req.url === '/principals/me/') return send(207, wrap(resp('/principals/me/', '<c:calendar-home-set><d:href>/cal/</d:href></c:calendar-home-set><card:addressbook-home-set><d:href>/card/</d:href></card:addressbook-home-set>')));
    if (req.method === 'PROPFIND' && req.url === '/cal/') return send(207, wrap(resp('/cal/', '<d:resourcetype><d:collection/></d:resourcetype>') + resp('/cal/home/', '<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Home</d:displayname>')));
    if (req.method === 'PROPFIND' && req.url === '/card/') return send(207, wrap(resp('/card/', '<d:resourcetype><d:collection/></d:resourcetype>') + resp('/card/main/', '<d:resourcetype><d:collection/><card:addressbook/></d:resourcetype><d:displayname>People</d:displayname>')));
    if (req.method === 'REPORT' && req.url === '/cal/home/') { state.query = body; return send(207, wrap(resp('/cal/home/e1.ics', `<d:getetag>"1"</d:getetag><c:calendar-data>${EV1.replace(/&/g, '&amp;')}</c:calendar-data>`) + resp('/cal/home/e2.ics', `<d:getetag>"2"</d:getetag><c:calendar-data><![CDATA[${EV2}]]></c:calendar-data>`))); }
    if (req.method === 'REPORT' && req.url === '/card/main/') return send(207, wrap(resp('/card/main/c1.vcf', `<d:getetag>"9"</d:getetag><card:address-data>${VCF}</card:address-data>`)));
    if (req.method === 'PUT') { if (state.put.has(req.url)) { rsp.writeHead(412); return rsp.end(); } state.put.set(req.url, body); rsp.writeHead(201); return rsp.end(); }
    rsp.writeHead(404); rsp.end();
  }); s.listen(0, '127.0.0.1', () => res(s)); });
}

test('1. events and contacts are read: zones become instants, all-day stays a day, folded lines and alarms do not confuse it', async () => {
  const state = { seen: [], put: new Map() }; const s = await server(state); const url = `http://127.0.0.1:${s.address().port}/`;
  const d = dav({ url, user: 'me', pass: 'app-pass', allowInsecure: true }); const got = await d.pull();
  assert.deepEqual(got.calendars.map((c) => c.name), ['Home']); assert.deepEqual(got.books.map((b) => b.name), ['People']);
  const e1 = got.events.find((e) => e.uid === 'e1'), e2 = got.events.find((e) => e.uid === 'e2');
  assert.equal(e1.title, 'Stand, up'); assert.equal(e1.start, '2026-12-15T14:00:00.000Z', '9am in New York in December is 14:00 UTC'); assert.equal(e1.place, 'Room 4'); assert.equal(e1.repeats, 'FREQ=WEEKLY');
  assert.equal(e2.allDay, true); assert.equal(e2.start, '2026-12-24'); assert.equal(e2.title, 'Holiday', 'the alarm inside it is not the event');
  assert.deepEqual(got.contacts[0].emails, ['ada@example.org']); assert.equal(got.contacts[0].org, 'Analytical, Engines'); assert.equal(got.contacts[0].name, 'Ada Lovelace');
  assert.ok(state.seen.every((x) => x.endsWith(' ok')), 'every request carried the sign-in'); assert.match(state.query, /time-range start="\d{8}T\d{6}Z"/);
  s.close();
});

test('2. a new event or contact is written to the server and never over one that is there', async () => {
  const state = { seen: [], put: new Map() }; const s = await server(state); const d = dav({ url: `http://127.0.0.1:${s.address().port}/`, user: 'me', pass: 'app-pass', allowInsecure: true });
  const href = await d.addEvent('/cal/home/', { uid: 'n1', title: 'Lunch, with Ada', start: '2026-12-20T12:00:00.000Z', end: '2026-12-20T13:00:00.000Z', place: 'Café', notes: 'two\nlines' });
  assert.equal(href, '/cal/home/n1.ics'); const back = parseEvents(state.put.get(href))[0]; assert.equal(back.title, 'Lunch, with Ada'); assert.equal(back.start, '2026-12-20T12:00:00.000Z'); assert.equal(back.notes, 'two\nlines');
  await assert.rejects(d.addEvent('/cal/home/', { uid: 'n1', title: 'again', start: '2026-12-20T12:00:00.000Z' }), /412/);
  await d.addContact('/card/main/', { uid: 'k1', name: 'Grace Hopper', emails: ['grace@navy.mil'], phones: ['+1 555'] }); assert.equal(parseContact(state.put.get('/card/main/k1.vcf')).emails[0], 'grace@navy.mil');
  assert.match(buildEvent({ uid: 'x', title: 't', start: '2026-12-24', allDay: true }), /DTSTART;VALUE=DATE:20261224/); s.close();
});

test('3. a wrong password is reported, an address that is not https is refused, and the server cannot send us to another address', async () => {
  const state = { seen: [], put: new Map() }; const s = await server(state); const url = `http://127.0.0.1:${s.address().port}/`;
  await assert.rejects(dav({ url, user: 'me', pass: 'wrong', allowInsecure: true }).pull(), (e) => /refused the sign-in/.test(e.message) && !e.message.includes('wrong'));
  assert.throws(() => dav({ url, user: 'me', pass: 'x' }), /https/);
  const d = dav({ url, user: 'me', pass: 'app-pass', allowInsecure: true });
  await assert.rejects(d.addEvent('http://evil.example/cal/', { uid: 'z', title: 't', start: '2026-12-20T12:00:00.000Z' }), /another address/); s.close();
});
