// gmail-imap.mjs: reading Gmail with an app password, against a stand-in mailbox (no real account)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appPassword, imapReader, mailAddress } from '../gmail-imap.mjs';

const PASS = 'abcd efgh ijkl mnop', enc = new TextEncoder();
function mailbox({ count = 3, cut = 0 } = {}) {
  const said = []; let dials = 0;
  const dial = async (take, over) => {
    dials++; const me = dials, say = (s) => { for (let i = 0; i < s.length; i += 7) take(enc.encode(s.slice(i, i + 7))); };   // in small pieces, as a network gives it
    setTimeout(() => say('* OK ready\r\n'), 0);
    return { close() {}, send(bytes) {
      const line = new TextDecoder().decode(bytes).trimEnd(), [t, ...rest] = line.split(' '), c = rest.join(' '); said.push(c);
      if (cut && me <= cut && /FETCH/.test(c)) return over();
      if (c.startsWith('LOGIN')) return say(c.includes('"abcdefghijklmnop"') ? `${t} OK\r\n` : `${t} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
      if (c.startsWith('EXAMINE')) return say(`* ${count} EXISTS\r\n${t} OK [READ-ONLY]\r\n`);
      if (c.startsWith('UID FETCH')) { const m = 'From: A <a@a.test>\r\nSubject: Hi\r\n\r\nThe words.'; return say(`* 1 FETCH (UID 11 BODY[]<0> {${m.length}}\r\n${m})\r\n${t} OK\r\n`); }
      const [a, b] = /FETCH (\d+):(\d+)/.exec(c).slice(1).map(Number); let out = '';
      for (let n = a; n <= b; n++) { const h = `From: P${n} <p@a.test>\r\nSubject: S${n}\r\n\r\n`; out += `* ${n} FETCH (UID ${n + 10} FLAGS (${n === 1 ? '\\Seen' : ''}) INTERNALDATE "0${n}-Dec-2025 10:00:00 +0000" BODY[HEADER.FIELDS (FROM SUBJECT DATE)] {${h.length}}\r\n${h})\r\n`; }
      say(`${out}${t} OK\r\n`);
    } };
  };
  return { dial, said, dials: () => dials };
}

test('only Google\'s sixteen letters are an app password, so an ordinary password never leaves the page', () => {
  assert.equal(appPassword(PASS), 'abcdefghijklmnop'); for (const bad of ['hunter2', '', 'abcd efgh ijkl mno1', 'abcdefghijklmnopq']) assert.equal(appPassword(bad), '');
  assert.equal(mailAddress(' me@gmail.com '), 'me@gmail.com'); for (const bad of ['me', 'a b@c.d', 'a"@b.c', 'a\r\n@b.c']) assert.equal(mailAddress(bad), '');
  assert.throws(() => imapReader({ address: 'me@gmail.com', pass: 'hunter2', dial() { throw new Error('dialled'); } }), /app password/);
});

test('the inbox comes newest first and in pages, a message opens, and nothing it sends can change the mailbox', async () => {
  const box = mailbox(), r = imapReader({ address: 'me@gmail.com', pass: PASS, dial: box.dial });
  const one = await r.inbox({ max: 2 }); assert.deepEqual(one.items.map((m) => [m.id, m.subject, m.unread]), [['13', 'S3', true], ['12', 'S2', true]]);
  const two = await r.inbox({ page: one.next, max: 2 }); assert.deepEqual(two.items.map((m) => [m.id, m.unread]), [['11', false]]); assert.equal(two.next, '');
  assert.match(JSON.stringify(await r.message('11')), /The words\./); assert.equal(await r.message('1 STORE'), null);
  assert.equal(box.dials(), 1); for (const c of box.said) assert.match(c, /^(LOGIN|EXAMINE|FETCH|UID FETCH) /); assert.ok(box.said.filter((c) => /FETCH/.test(c)).every((c) => c.includes('BODY.PEEK[')), 'and nothing is marked read'); r.close();
});

test('a wrong password says so; a line that was cut is made again once', async () => {
  const no = mailbox(); await assert.rejects(imapReader({ address: 'me@gmail.com', pass: 'zzzz zzzz zzzz zzzz', dial: no.dial }).inbox(), (e) => e.code === 'signed-out');
  const cut = mailbox({ cut: 1 }); assert.equal((await imapReader({ address: 'me@gmail.com', pass: PASS, dial: cut.dial }).inbox()).items.length, 3); assert.equal(cut.dials(), 2);
  const dead = mailbox({ cut: 9 }); await assert.rejects(imapReader({ address: 'me@gmail.com', pass: PASS, dial: dead.dial }).inbox(), (e) => e.code === 'closed'); assert.equal(dead.dials(), 2);
});
