import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromFile, fromPicker, sortOut, fromMail, phoneKey } from '../contacts-import.mjs';

test('many cards in one file: Apple’s groups, folded lines, old phones’ quoted text', () => {
  const l = fromFile('BEGIN:VCARD\r\nVERSION:3.0\r\nN:Ray;Ana;;;\r\nFN:Ana Ray\r\nitem1.EMAIL;type=INTERNET:Ana@X.org\r\nitem1.X-ABLabel:work\r\nTEL;type=CELL:+1 (615) 555-0101\r\nNOTE:one\r\n  two\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:;=C3=89lodie;;;\r\nTEL;CELL:0612345678\r\nEND:VCARD\r\nBEGIN:VCARD\r\nEND:VCARD\r\n');
  assert.deepEqual(l.map((c) => [c.name, c.emails, c.phones]), [['Ana Ray', ['ana@x.org'], ['+1 (615) 555-0101']], ['Élodie', [], ['0612345678']]]);
});
test('Google’s CSV, new and old headings, quotes and commas', () => {
  const a = fromFile('First Name,Middle Name,Last Name,Organization Name,Notes,E-mail 1 - Label,E-mail 1 - Value,Phone 1 - Label,Phone 1 - Value\nAna,,Ray,"Ray, Inc.","said ""hi""",* Work,ana@x.org ::: a@y.org,Mobile,615 555 0101\n,,,,,,,,\n');
  assert.deepEqual(a, [{ uid: '', name: 'Ana Ray', emails: ['ana@x.org', 'a@y.org'], phones: ['615 555 0101'], org: 'Ray, Inc.', notes: 'said "hi"' }]);
  assert.equal(fromFile('\uFEFFName,Given Name,E-mail 1 - Type,E-mail 1 - Value\nBo Li,Bo,*,bo@x.org')[0].emails[0], 'bo@x.org');
});
test('the same person twice is one, and what is new about them is added', () => {
  const have = [{ id: 'c1', pending: true, name: 'Ana', emails: ['ana@x.org'], phones: [] }, { id: 's', name: 'Server', emails: ['s@x.org'], phones: [] }];
  const r = sortOut(have, [{ name: 'Ana Ray', emails: ['ANA@x.org'], phones: ['+1 615 555 0101'] }, { name: 'A. Ray', emails: [], phones: ['6155550101'] }, { name: 'Bo', emails: ['bo@x.org'], phones: [] }, { name: 'Bo', emails: ['bo@x.org'], phones: [] }, { name: 'Server', emails: ['s@x.org'], phones: ['1234567'] }]);
  assert.deepEqual(r.add.map((c) => c.name), ['Bo']); assert.deepEqual(r.change.map((c) => [c.id, c.name, c.phones]), [['c1', 'Ana', ['+1 615 555 0101']]]);
  assert.equal(sortOut([{ id: 'x', pending: true, name: 'Sam', emails: ['one@x.org'], phones: [] }], [{ name: 'Sam', emails: ['two@x.org'], phones: [] }]).add.length, 1, 'two people may share a name');
  assert.equal(phoneKey('+1 (615) 555-0101'), phoneKey('615 555 0101')); assert.equal(phoneKey('911'), '');
});
test('people already written with are offered; machines and contacts are not', () => {
  const mail = [{ box: 'sent', to: ['Cy <cy@x.org>'] }, { box: 'in', from: 'no-reply@shop.example' }, { box: 'in', from: 'no-reply@shop.example' }, { box: 'in', from: 'once@x.org' }, { box: 'sent', to: ['ana@x.org'] }];
  assert.deepEqual(fromMail(mail, [{ emails: ['ana@x.org'] }]).map((c) => [c.name, c.emails[0]]), [['Cy', 'cy@x.org']]);
  assert.deepEqual(fromPicker([{ name: ['Di'], tel: ['1'], email: [] }, {}]).length, 1);
});
test('what is imported stays here: a mail account’s helper does not send it on', async () => {
  const fs = await import('node:fs'), page = fs.readFileSync(new URL('../people.js', import.meta.url), 'utf8');
  assert.match(page, /pimPut\('ct-out\+', \{ id: c\.id[^\n]*\{ acct: 'here' \}\) \}\)/);
  const { openSpace } = await import('../engine.mjs'), B = await import('../vendor/pharos/browser-store.mjs'), { syncDav } = await import('../pim.mjs'), cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
  const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }), sent = [];
  s.append('ct-out+', { id: 'a', name: 'Imported', emails: [], phones: [], acct: 'here' }); s.append('ct-out+', { id: 'b', name: 'By hand', emails: [], phones: [] }); await s.settle();
  await syncDav(s, { id: 'work', dav: { url: 'https://x.example' } }, { dav: () => ({ pull: async () => ({ events: [], contacts: [], calendars: [], books: [{ name: 'c', href: '/c/' }] }), addContact: async (h, c) => sent.push(c.name) }) }, 0);
  assert.deepEqual(sent, ['By hand']); s.close();
});
