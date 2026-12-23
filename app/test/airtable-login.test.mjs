// Airtable as an app a person signs in to, on the Logins page (airtable-ui.js), against the stand-in Airtable and the engine's own sealed store.
// Wrong would look like: the token shown in full, written to the log, kept after signing out, or saved although Airtable refused it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { airtable } from '../source-airtable.mjs';
import * as sync from '../airtable-sync.mjs';
import { fakeAirtable } from './airtable-fake.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const TOKEN = 'patAnaNOTREAL.0123456789abcd';

test('sign in keeps the token sealed and never shows it; a refused one is not kept; sign out forgets it', async () => {
  const at = await fakeAirtable({ tokens: { [TOKEN]: { user: 'usrAna', email: 'ana@example.com', level: 'edit' } } });
  const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  try {
    const els = { attoken: { value: '' }, atbases: { innerHTML: '' }, atsaylog: { textContent: '' } };
    const page = vm.createContext({ ENGINE: sp, D: { ws: [] }, window: {}, document: { getElementById: (id) => els[id] || null }, localStorage: { getItem: () => null },
      esc: String, ic: () => '', render: () => {}, keepNow: async () => true, confirm: () => true });
    page.window.ENGINE = sp;
    vm.runInContext(fs.readFileSync(path.join(here, '..', 'airtable-ui.js'), 'utf8') + '\n;globalThis.AT = AT; globalThis.signIn = airtblSignIn; globalThis.signOut = airtblSignOut;', page);
    page.AT.mods = { sync, src: { airtable: (o) => airtable({ ...o, api: at.url, everyMs: 0, waitMs: 5 }) } };
    await page.AT.refresh(); page.AT.asked = true;
    assert.match(page.AT.loginsCard(), /Sign in to Airtable/);

    els.attoken.value = 'patWRONG.zzzz'; await page.signIn();
    assert.deepEqual(await sp.airtableAccounts(), {}, 'a refused token is not kept');
    assert.ok(els.atsaylog.textContent && !els.atsaylog.textContent.includes('patWRONG'));

    els.attoken.value = TOKEN; await page.signIn();
    assert.equal((await sp.airtableAccounts()).login.token, TOKEN);
    const card = page.AT.loginsCard();
    assert.ok(card.includes('ana@example.com') && card.includes('abcd') && card.includes('Sign out'));
    assert.ok(!card.includes(TOKEN) && !card.includes('NOTREAL'), 'never shown in full');
    assert.match(els.atbases.innerHTML, /Import/);
    const log = JSON.stringify(await sp.raw()); assert.ok(log.length > 20 && !log.includes(TOKEN), 'not in the log or anything a colleague receives');

    await page.signOut();
    assert.deepEqual(await sp.airtableAccounts(), {});
    assert.match(page.AT.loginsCard(), /Sign in to Airtable/);
  } finally { await sp.close(); await at.close(); }
});

test('view access in Airtable: no page edit reaches the copy, whichever view it is typed in; edit access and other tables are not stopped', async () => {
  const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
  const line = (name) => html.split('\n').find((l) => l.startsWith(`async function ${name}(`));
  const wrote = [], alerts = [];
  const page = vm.createContext({ window: {}, localStorage: { getItem: () => null }, alert: (m) => alerts.push(m), UNSAVED: false, SEEDING: false, wasRemoved: () => false, mirrorNote: () => {}, refreshLog: () => {}, fold: () => ({}), render: () => {}, D: {},
    ENGINE: { mirror: false, append: (op, body) => { wrote.push([op, body.tb]); return { id: 'e' + wrote.length }; } } });
  vm.runInContext(fs.readFileSync(path.join(here, '..', 'airtable-ui.js'), 'utf8') + '\n;globalThis.AT = AT;\n' + line('appendQ') + '\n' + line('act'), page);
  page.AT.accounts = { appRead: { level: 'read' }, appEdit: { level: 'edit' } };
  for (const write of ['appendQ', 'act']) for (const op of ['cell=', 'row+']) assert.equal((await page[write](op, { tb: 'src-airtable-appRead-t1' })).id, null, `${write} ${op}`);
  assert.deepEqual(wrote, []); assert.match(alerts[0], /view access/); assert.equal(alerts.length, 1, 'said once, not once a field');
  await page.appendQ('cell=', { tb: 'src-airtable-appEdit-t1' }); await page.act('row+', { tb: 't9' });
  assert.deepEqual(wrote.map((x) => x[1]), ['src-airtable-appEdit-t1', 't9']);
  assert.ok(!/ENGINE\.append/.test(fs.readFileSync(path.join(here, '..', 'tableviews.js'), 'utf8')), 'the views write only through appendQ or act');
});
