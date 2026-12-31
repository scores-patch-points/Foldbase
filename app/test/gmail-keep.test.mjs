// gmail-keep.mjs and what mime.mjs hands on as a page: mail kept on this device is unreadable without its key, follows the inbox, and goes at sign-out. The page itself in a real browser: e2e/gmail-kept.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserStore, keptMail, memoryStore, newMailKey } from '../gmail-keep.mjs';
import { parseMessage } from '../mime.mjs';
import { imapReader } from '../gmail-imap.mjs';

const list = (...ids) => ({ address: 'me@example.org', items: ids.map((id) => ({ id, subject: `Subject ${id}` })), next: '', born: '7' });
const all = (store) => [...store.held].map(([n, b]) => n + new TextDecoder('latin1').decode(b)).join('\n');

test('what is kept comes back after a restart, and the disk holds none of it, not even a message\'s number', async () => {
  const store = memoryStore(), key = newMailKey(), K = keptMail({ key, store });
  await K.setList(list('msg-number-1')); await K.keep('msg-number-1', { subject: 'Rent is late', text: 'pay by Friday', html: '<p>pay by Friday</p>' });
  const again = keptMail({ key, store }); assert.equal((await again.list()).items[0].id, 'msg-number-1'); assert.equal((await again.message('msg-number-1')).text, 'pay by Friday');
  for (const w of ['Rent', 'Friday', 'example.org', 'msg-number-1', 'Subject', key]) assert.ok(!all(store).includes(w), w);
  const other = keptMail({ key: newMailKey(), store }); assert.equal(await other.list(), null); assert.equal(await other.message('msg-number-1'), null);
});
test('a record moved to another\'s place does not open', async () => {
  const store = memoryStore(), key = newMailKey(), K = keptMail({ key, store }); await K.setList(list('a', 'b')); await K.keep('b', { text: 'two' });
  const before = new Set(store.held.keys()); await K.keep('a', { text: 'one' }); const [moved] = [...store.held.keys()].filter((n) => !before.has(n));
  for (const n of before) store.held.set(n, store.held.get(moved));
  assert.equal(await keptMail({ key, store }).message('b'), null); assert.equal((await keptMail({ key, store }).message('a')).text, 'one');
});
test('what left the inbox leaves the device; the oldest go when there is no room; after sign-out nothing is written', async () => {
  const store = memoryStore(), key = newMailKey(), K = keptMail({ key, store, room: 700 }); await K.setList(list('a', 'b', 'c')); const m = { text: 'x'.repeat(300) };
  await K.keep('a', m); await K.setList(list('b', 'c')); assert.equal(await K.message('a'), null, 'gone from Gmail'); assert.equal(await K.has('a'), false);
  await K.keep('b', m); await K.keep('c', m); await K.keep('d', m); assert.equal(await K.message('b'), null, 'no room'); assert.ok(await K.message('d'));
  await K.clear(); await K.keep('late', m); assert.equal(store.held.size, 0);
});

const eml = (type, body) => new TextEncoder().encode(`From: A <a@a.test>\r\nSubject: Hi\r\nContent-Type: ${type}\r\n\r\n${body}`);
const part = (type, body, more = '') => `Content-Type: ${type}\r\n${more}\r\n${body}\r\n`;
test('a letter written two ways is shown the rich way, once, with the picture it carries in its place', () => {
  const inner = `--i\r\n${part('text/plain', 'plain words')}--i\r\n${part('text/html; charset=utf-8', '<b>rich</b> <img src="cid:logo@x">')}--i--\r\n`;
  const m = parseMessage(eml('multipart/related; boundary="o"', `--o\r\n${part('multipart/alternative; boundary="i"', inner)}--o\r\n${part('image/png; name="logo.png"', 'iVBORw0K', 'Content-ID: <logo@x>\r\nContent-Transfer-Encoding: base64\r\n')}--o--\r\n`), { page: true });
  assert.ok(m.html.includes('<b>rich</b>') && m.html.includes('src="data:image/png;base64,iVBORw0K"') && !m.html.includes('plain words')); assert.equal(m.text.trim(), 'plain words'); assert.deepEqual(m.attachments, []);
});
test('words beside the page are kept as words, a picture nothing points to is an attachment, and only who asks for a page gets one', () => {
  const raw = eml('multipart/mixed; boundary="o"', `--o\r\n${part('text/html', '<p>top</p>')}--o\r\n${part('text/plain', 'list footer <not a tag>')}--o\r\n${part('image/png; name="p.png"', 'iVBORw0K', 'Content-ID: <p>\r\nContent-Transfer-Encoding: base64\r\n')}--o--\r\n`), m = parseMessage(raw, { page: true });
  assert.ok(m.html.includes('<p>top</p>') && m.html.includes('list footer &lt;not a tag&gt;')); assert.deepEqual(m.attachments.map((a) => [a.name, Object.keys(a).sort().join()]), [['p.png', 'name,size,type']]);
  assert.equal(parseMessage(raw).html, undefined); assert.equal(parseMessage(eml('text/plain', 'only words'), { page: true }).html, undefined);
});
test('the mailbox says when its numbers start again', async () => {
  const dial = async (take) => { const say = (s) => take(new TextEncoder().encode(s)); setTimeout(() => say('* OK\r\n'), 0); return { close() {}, send(b) { const [t, ...c] = new TextDecoder().decode(b).trimEnd().split(' '); say(c[0] === 'EXAMINE' ? `* 0 EXISTS\r\n* OK [UIDVALIDITY 42] UIDs valid\r\n${t} OK\r\n` : `${t} OK\r\n`); } }; };
  const r = imapReader({ address: 'me@gmail.com', pass: 'abcdefghijklmnop', dial }); assert.equal((await r.inbox()).born, '42'); r.close();
});
test('in the Mac\'s vault the browser\'s own storage is not touched', async () => {
  globalThis.EODB_KEEP = {}; try { const store = await browserStore(), K = keptMail({ key: newMailKey(), store }); await K.setList(list('a')); assert.ok(store.held.size); } finally { delete globalThis.EODB_KEEP; }   // node has no indexedDB: reaching for it would throw
});
