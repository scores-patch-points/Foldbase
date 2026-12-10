// What each place and device is for, and whether everyone can stay in sync. The verdict is checked against a second, separately written statement of the rule, over thousands of random networks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLACE_KINDS, ROLE_INFO, RULE, placeKind, roleOf, describeChoices, plan, stateRank } from '../network-plan.mjs';
import { ROUTES } from '../installs.mjs';

const relay = { uri: 'relay:https://r.example', ok: true }, drive = { uri: 'gdrive:abc.apps.googleusercontent.com', ok: true }, bridge = { uri: 'mailbox:http://127.0.0.1:8854#tok', ok: true };
const me = (role = 'node') => ({ id: 'a', self: true, role }), other = (role = 'node') => ({ id: 'b', self: false, role });

test('every kind of route the install catalog knows is classified, and an unknown one is described as unknown, never as a dead drop', () => {
  for (const r of ROUTES) assert.ok(PLACE_KINDS[r.scheme], `${r.scheme} has no place kind`);
  for (const s of Object.keys(PLACE_KINDS)) assert.ok(ROUTES.some((r) => r.scheme === s), `${s} is not a route the catalog knows`);
  const odd = placeKind('mystery:thing'); assert.equal(odd.id, 'other'); assert.equal(odd.defaultRole, 'personal'); assert.equal(odd.reaches, 'unknown');
  for (const k of [...Object.values(PLACE_KINDS), odd]) { assert.ok(k.label && k.note && k.note.endsWith('.'), k.id); assert.ok(['everyone', 'same-account', 'live', 'hand', 'bridge', 'unknown'].includes(k.reaches), k.id); }
});

test('what reaches whom: a relay, a mailbox server, a script of yours and a radio store reach everyone; a private Drive, Gmail, Microsoft, Fastmail or Filen account reaches only itself; a bridge on this computer only this computer', () => {
  for (const s of ['relay', 'http', 'mailbox', 'gscript', 'gdrop', 'reticulum', 'lxmf', 'lora']) { assert.equal(PLACE_KINDS[s].reaches, 'everyone', s); assert.equal(PLACE_KINDS[s].defaultRole, 'dead-drop', s); }
  for (const s of ['gdrive', 'gmail', 'outlook', 'jmap', 'filen']) { assert.equal(PLACE_KINDS[s].reaches, 'same-account', s); assert.equal(PLACE_KINDS[s].defaultRole, 'personal', s); }
  for (const s of ['direct', 'webrtc', 'nearby', 'file']) assert.equal(PLACE_KINDS[s].live, true, s);
  for (const u of ['mailbox:http://127.0.0.1:8854#t', 'mailbox:http://localhost:9#t', 'relay:http://[::1]:8853']) { assert.equal(placeKind(u).id, 'bridge', u); assert.equal(placeKind(u).defaultRole, 'personal', u); }
  assert.equal(placeKind('mailbox:https://mail.example.org#t').id, 'mailbox', 'a mailbox on the internet is not a bridge');
});

test('a place\'s role is what was chosen if that is a role it can have, else what its kind starts as; direct and file routes keep nothing, so they have no role', () => {
  assert.equal(roleOf(drive.uri), 'personal'); assert.equal(roleOf(drive.uri, 'dead-drop'), 'dead-drop'); assert.equal(roleOf(relay.uri), 'dead-drop'); assert.equal(roleOf(relay.uri, 'personal'), 'personal');
  for (const junk of ['server', 'node', '', null, undefined, 'DEAD-DROP', {}]) assert.equal(roleOf(drive.uri, junk), 'personal', String(junk));
  for (const u of ['webrtc:peers', 'direct:tcp://x:1', 'nearby:', 'file:by-hand']) assert.equal(roleOf(u, 'dead-drop'), 'live', u);
});

test('Google Drive can be personal storage or a dead drop: the choices say which fits, and why, for one person and for several', () => {
  const alone = describeChoices(drive.uri, { people: 1 }), many = describeChoices(drive.uri, { people: 3 });
  assert.deepEqual(alone.map((c) => c.role), ['personal', 'dead-drop']);
  assert.equal(alone[1].fits, true); assert.match(alone[1].why, /same account/); assert.equal(alone[0].recommended, true, 'personal is where it starts');
  assert.equal(many[1].fits, false); assert.match(many[1].why, /other people/i); assert.match(many[1].why, /Google Drive dead drop/, 'and it points to the one that does reach them'); assert.equal(many[0].recommended, true);
  const r = describeChoices(relay.uri, { people: 5 }); assert.equal(r[1].fits, true); assert.equal(r[1].recommended, true);
  assert.deepEqual(describeChoices('webrtc:peers'), [], 'nothing to choose for a live link');
  assert.equal(describeChoices(bridge.uri)[1].fits, true); assert.match(describeChoices(bridge.uri)[1].why, /own bridge/);
});

test('the verdicts, case by case', () => {
  const s = (o) => plan(o).state;
  assert.equal(s({}), 'solo'); assert.equal(s({ linked: false, places: [drive] }), 'solo', 'a private backup alone, with nothing shared yet, is still only on this device'); assert.match(plan({ linked: false, places: [drive] }).detail, /Google Drive keeps a private copy/); assert.equal(s({ linked: false, places: [relay] }), 'ready', 'but a dead drop makes it ready before anything else is linked');
  assert.equal(s({ byHand: true }), 'by-hand'); assert.equal(plan({ byHand: true }).dot, 'solo');
  assert.equal(s({ linked: true }), 'needs-meeting-point', 'shared, but with no place and no server');
  assert.equal(s({ linked: true, places: [{ ...drive, role: 'personal' }] }), 'needs-meeting-point', 'personal storage alone does not keep devices in step');
  assert.equal(s({ linked: true, places: [relay] }), 'ready'); assert.equal(s({ linked: true, places: [{ ...relay, role: 'personal' }] }), 'needs-meeting-point', 'a relay chosen as personal storage is not a meeting point');
  assert.equal(s({ linked: true, places: [{ ...drive, role: 'dead-drop' }], people: 1 }), 'ready', 'Drive as a dead drop works for one person\'s devices');
  assert.equal(s({ linked: true, places: [{ ...drive, role: 'dead-drop' }], people: 2 }), 'partial', 'but not for two people');
  assert.equal(s({ linked: true, places: [{ ...drive, role: 'dead-drop' }, relay], people: 2 }), 'ready', 'a relay as well fixes that');
  assert.equal(s({ linked: true, places: [{ ...relay, ok: false }] }), 'down'); assert.equal(s({ linked: true, places: [{ ...relay, ok: false }], nodes: [other('server')] }), 'ready', 'a server on makes up for a dead drop that is down');
  assert.equal(s({ linked: true, nodes: [me('server')] }), 'ready', 'this device, as a server, counts'); assert.equal(s({ linked: true, nodes: [me(), other()] }), 'needs-meeting-point', 'ordinary devices do not');
  assert.equal(s({ linked: true, places: [{ ...bridge, role: 'dead-drop' }] }), 'ready'); assert.equal(s({ linked: true, places: [bridge] }), 'needs-meeting-point', 'a bridge starts as personal storage');
  assert.equal(s({ linked: true, places: [{ uri: 'webrtc:peers', ok: true }, { uri: 'nearby:', ok: true }] }), 'needs-meeting-point', 'live links are not places that keep anything');
});

test('the headline, the colour and the next steps always agree with the state, and say what the person can do', () => {
  const cases = [{}, { byHand: true }, { linked: true }, { linked: true, places: [relay] }, { linked: true, places: [{ ...drive, role: 'dead-drop' }], people: 2 }, { linked: true, places: [{ ...relay, ok: false }] }, { linked: true, nodes: [me('server')] }];
  const dot = { solo: 'solo', 'by-hand': 'solo', ready: 'ok', partial: 'warn', down: 'warn', 'needs-meeting-point': 'warn' };
  for (const c of cases) {
    const r = plan(c); assert.equal(r.dot, dot[r.state], r.state); assert.ok(r.headline.length > 8 && r.detail.endsWith('.'), r.state);
    assert.equal(new Set(r.next.map((n) => n.id)).size, r.next.length); for (const n of r.next) assert.ok(['add-dead-drop', 'add-server', 'fix-dead-drop', 'add-backup'].includes(n.id) && n.say.endsWith('.'), n.id);
  }
  assert.ok(plan({ linked: true }).next.some((n) => n.id === 'add-dead-drop') && plan({ linked: true }).next.some((n) => n.id === 'add-server'), 'with nothing, both ways are offered');
  assert.ok(plan({ linked: true, nodes: [me('server')] }).next.some((n) => n.id === 'add-dead-drop'), 'a server alone is ready, and the plan still suggests a dead drop');
  assert.ok(!plan({ linked: true, places: [relay] }).next.some((n) => n.id === 'add-dead-drop'));
});

test('the rule and the role words are plain and say the same thing everywhere', () => {
  for (const w of ['dead drop', 'server', 'Personal storage']) assert.ok(RULE.includes(w) || RULE.toLowerCase().includes(w.toLowerCase()), w);
  assert.match(RULE, /Nobody has to keep everything/); assert.match(ROLE_INFO.node.short, /fetches the rest when you open it/); assert.match(ROLE_INFO.server.short, /full copy/);
  assert.deepEqual(Object.keys(ROLE_INFO).sort(), ['dead-drop', 'node', 'personal', 'server']);
  for (const r of Object.values(ROLE_INFO)) { assert.ok(r.name && r.short.endsWith('.')); }
  assert.match(ROLE_INFO.server.short, /stays on/); assert.match(ROLE_INFO['dead-drop'].short, /nobody else is on/);
});

// ---- the verdict against a second statement of the rule, over random networks ----
test('"ready" means exactly that a working meeting point exists: checked over 4,000 random networks, with a second statement of the rule', () => {
  let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }, pick = (a) => a[Math.floor(rnd() * a.length)];
  const URIS = ['relay:https://a.example', 'mailbox:https://m.example#t', 'gdrive:x', 'gmail:x', 'jmap:api.fastmail.com', 'reticulum:' + 'ab'.repeat(16), 'mailbox:http://127.0.0.1:8854#t', 'webrtc:peers', 'nearby:', 'file:by-hand', 'mystery:x'];
  // the rule, written from the plain words: a meeting point is a dead drop that answers and reaches the people who need it, or a server
  const reaches = (u) => (/^(relay|http|mailbox|lora|gscript|reticulum|lxmf):/.test(u) && !/127\.0\.0\.1/.test(u) ? 'all' : /^(gdrive|gmail|outlook|jmap|filen):/.test(u) ? 'account' : /127\.0\.0\.1/.test(u) ? 'bridge' : 'none');   // regex-ok: a test's own reading of a route
  const meetingPoint = (places, nodes, people) => nodes.some((n) => n.role === 'server') || places.some((p) => p.ok !== false && (p.role || (reaches(p.uri) === 'all' ? 'dead-drop' : 'personal')) === 'dead-drop' && (reaches(p.uri) === 'all' || reaches(p.uri) === 'bridge' || (reaches(p.uri) === 'account' && people <= 1)));
  let ready = 0, notReady = 0;
  for (let i = 0; i < 4000; i++) {
    const places = Array.from({ length: Math.floor(rnd() * 4) }, () => ({ uri: pick(URIS), ok: rnd() < 0.8, ...(rnd() < 0.4 ? { role: pick(['dead-drop', 'personal']) } : {}) }));
    const nodes = Array.from({ length: Math.floor(rnd() * 3) }, (_, j) => ({ id: 'n' + j, self: j === 0, role: rnd() < 0.3 ? 'server' : 'node' })), people = rnd() < 0.5 ? 1 : 2 + Math.floor(rnd() * 3);
    const real = places.filter((p) => !/^(webrtc|nearby|file):/.test(p.uri)), r = plan({ places, nodes, people, linked: true }), want = meetingPoint(real, nodes, people);
    assert.equal(r.state === 'ready', want, `${JSON.stringify({ places, nodes, people })} -> ${r.state}`); want ? ready++ : notReady++;
    // adding a working dead drop that reaches everyone, or a server, never makes it worse, and makes it ready
    const better = plan({ places: [...places, { uri: 'relay:https://extra.example', ok: true }], nodes, people, linked: true }); assert.ok(stateRank(better.state) >= stateRank(r.state)); assert.equal(better.state, 'ready');
    assert.equal(plan({ places, nodes: [...nodes, { id: 'srv', self: false, role: 'server' }], people, linked: true }).state, 'ready');
  }
  assert.ok(ready > 800 && notReady > 800, `both outcomes came up often: ${ready} ready, ${notReady} not`);
});
