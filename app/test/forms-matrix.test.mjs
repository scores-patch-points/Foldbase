// public forms over Matrix, against the stand-in (see its first line for what that does not prove)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../forms.mjs';
import * as M from '../forms-matrix.mjs';
import { standin } from './matrix-standin.mjs';

const servers = [];
const start = async (o) => { const s = await standin(o); servers.push(s); return s; };
test.after(async () => { for (const s of servers) await s.close(); });
const ID = 'ab'.repeat(16);
const TABLE = () => ({ id: 't1', name: 'Signup', f: [{ id: 'f1', n: 'Name', t: 'text' }, { id: 'f2', n: 'Submitted', t: 'datetime' }], r: [] });
async function setUp(o) {
  const hs = await start(o), inbox = await M.register(hs.url), key = await F.newInboxKey(), conf = F.defaultForm(TABLE());
  const body = { id: ID, def: conf.def, look: conf.look, theme: F.themeOf(conf.look), pub: key.pub, owner: inbox.userId };
  const put = await M.publish({ inbox, body });
  return { hs, inbox, key, conf, body, ...put };
}
test('each device gets an account of its own, and no password is kept', async () => {
  const hs = await start(), a = await M.register(hs.url), b = await M.register(hs.url);
  assert.notEqual(a.userId, b.userId);
  assert.deepEqual(Object.keys(a).sort(), ['hs', 'token', 'userId']);
});

test('publish, answer from two devices, collect: two rows, and the homeserver never held anything readable', async () => {
  const hs = await start({ slow: 2 }), inbox = await M.register(hs.url), keys = await F.newInboxKey(), table = TABLE(), conf = F.defaultForm(table);
  conf.def.title = 'SECRET-TITLE';
  const { room, key } = await M.publish({ inbox, body: { id: ID, def: conf.def, look: conf.look, pub: keys.pub, owner: inbox.userId } });
  const link = new URLSearchParams(new URL(M.linkFor('https://app.example/form.html', { hs: hs.url, room, key })).hash.slice(1));
  assert.deepEqual([link.get('s'), link.get('r'), link.get('k')], [hs.url, room, key]);
  for (const name of ['SECRET-ONE', 'SECRET-TWO']) {
    const who = await M.register(hs.url), form = await M.readForm({ account: who, room, key });
    assert.equal(form.def.title, 'SECRET-TITLE');
    const sealed = await F.sealReply(form.pub, form.id, { sid: F.randomHex(12), answers: { f1: name } }), progress = {};
    await M.sendReply({ account: who, form, sealed, progress });
    await M.sendReply({ account: who, form, sealed, progress });   // pressing Send again after a lost answer
  }
  for (const b of hs.media.values()) assert.ok(!b.includes('SECRET'));
  assert.ok(!JSON.stringify([...hs.rooms.values()].map((r) => [[...r.state], r.events])).includes('SECRET'));

  // a stranger inviting the inbox to some other room is ignored
  const junk = await M.register(hs.url); await M.client(junk).createRoom({ name: 'win a prize', invite: [inbox.userId] });
  const server = M.inboxOf({ inbox, room, formId: ID }), kept = [];
  const result = await F.collect({ server, id: ID, privateKey: keys.priv, table, conf, keep: async (row) => { kept.push(row.v.f1); table.r.push(row); } });
  assert.deepEqual(result, { added: 2, unreadable: 0 });
  assert.deepEqual(kept.sort(), ['SECRET-ONE', 'SECRET-TWO']);
  assert.equal((await server.status()).inbox.length, 0, 'the inbox has left the rooms it emptied');
});

test('updating keeps the link; closing is seen by the page', async () => {
  const s = await setUp(), visitor = await M.register(s.hs.url);
  const again = await M.publish({ inbox: s.inbox, room: s.room, key: s.key, body: { ...s.body, def: { title: 'Second' } } });
  assert.deepEqual(again, { room: s.room, key: s.key });
  assert.equal((await M.readForm({ account: visitor, room: s.room, key: s.key })).def.title, 'Second');
  await M.close({ inbox: s.inbox, room: s.room });
  assert.deepEqual(await M.readForm({ account: visitor, room: s.room, key: s.key }), { open: false });
});

test('a visitor cannot change a form, and a wrong key opens nothing', async () => {
  const s = await setUp(), visitor = await M.register(s.hs.url);
  await assert.rejects(M.client(visitor).setState(s.room, M.FORM_EVENT, { open: false }), /not yours/);
  await assert.rejects(M.readForm({ account: visitor, room: s.room, key: M.newLinkKey() }), /could not be opened/);
});

test('collecting works when the server answers an identical /sync from its cache (Synapse does, for two minutes): the second look is a new question', async () => {
  const hs = await start({ cacheSync: true }), inbox = await M.register(hs.url), keys = await F.newInboxKey(), table = TABLE(), conf = F.defaultForm(table);
  const { room, key } = await M.publish({ inbox, body: { id: ID, def: conf.def, look: conf.look, pub: keys.pub, owner: inbox.userId } });
  const who = await M.register(hs.url), form = await M.readForm({ account: who, room, key }); await M.sendReply({ account: who, form, sealed: await F.sealReply(form.pub, form.id, { sid: F.randomHex(12), answers: { f1: 'FIRST' } }), progress: {} });
  const server = M.inboxOf({ inbox, room, formId: ID }), kept = []; const result = await F.collect({ server, id: ID, privateKey: keys.priv, table, conf, keep: async (row) => { kept.push(row.v.f1); table.r.push(row); } });
  assert.deepEqual([result.added, kept], [1, ['FIRST']], 'a reply that arrives while the inbox is looking is found the same time, not two minutes later');
});
