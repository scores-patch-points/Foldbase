// The copy of a space kept in an account (under a passphrase, a passkey or a recovery key) is the person's own way back in, so it carries the engine's own-devices link: the device that
// opens it can change things at once, under rules where an ordinary link only looks. The same controls that end any link end it. Over a real relay, each device with its own storage.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as RS from '../rules-space.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = []; let relay;
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* already closed */ } } await relay?.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'own', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const sync = async (all, rounds = 3) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const say = (s, name) => s.append('ws+', { id: name.replaceAll(' ', '-'), name });
const counts = (s, name) => s.view().some((e) => e.op === 'ws+' && e.body.name === name && e.ok);
const holds = (s, name) => s.view().some((e) => e.op === 'ws+' && e.body.name === name);

/** a founder whose space has the rules the app gives a new one: only the founder adds people, and a device that is let in may write */
async function founder() {
  relay ||= await startRelay({ port: 0 });
  const F = await open(); say(F, 'start');
  await RS.setRule(F, 'add', 'founder'); await RS.setRule(F, 'newDevice', 'write');
  return { F, routes: [`relay:${relay.url}`] };
}

test('an ordinary link only looks; the own-devices link also writes, and what it writes counts at the founder', async () => {
  const { F, routes } = await founder();
  const shared = await F.share({ routes }), own = await F.ownLink({ routes }); await F.settle();
  const L = await open({ join: shared });
  assert.equal(L.mirror, true, 'control: under these rules a link looks only');
  const O = await open({ join: own });
  assert.equal(O.mirror, false);
  say(O, 'from the new device'); await sync([O, F]);
  assert.ok(counts(F, 'from the new device'));
  assert.equal(await F.ownLink({ routes }), own, 'asking again changes nothing');
});

for (const [control, end] of [['stopping sharing', (F) => F.stopSharing()], ['ending the links', (F) => F.unshare()]]) {
  test(`${control} ends it: a device that already used it, and one that uses the old copy later, add nothing that counts`, async () => {
    const { F, routes } = await founder();
    await F.share({ routes }); const own = await F.ownLink({ routes }); await F.settle();
    const O = await open({ join: own });
    say(O, 'while allowed'); await sync([O, F]); assert.ok(counts(F, 'while allowed'), 'control');
    await end(F); await sync([F]);
    try { say(O, 'after the end'); } catch (err) { assert.equal(err.code, 'REMOVED', 'a device that has heard it was taken out refuses the write itself'); }
    await sync([O, F]);
    assert.ok(!counts(F, 'after the end'), 'the device that had it writes nothing that counts');
    const late = await open({ join: own }).catch(() => null);   // refusing to open at all is as good
    if (late && !late.mirror) { try { say(late, 'from the old copy'); } catch (err) { assert.equal(err.code, 'REMOVED', 'or it has heard already, and refuses'); } await sync([late, F]); }
    assert.ok(!counts(F, 'from the old copy'), 'the old copy lets nobody write');
    if (control === 'stopping sharing' && late) { say(F, 'written since'); await sync([F, late]); assert.ok(!holds(late, 'written since'), 'and nothing new reaches it'); }
  });
}
