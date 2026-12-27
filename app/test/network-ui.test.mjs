// The words and screens for setting up a network. The rule for the words: say what a person can do, not how it works underneath. The choices are a relay, or a device that stays on;
// a private backup lives on the Backup & Sharing page, not in the wizard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COPY, JARGON, allWords, STEPS, wizardStart, canContinue, nextStep, prevStep, toggle, badgeHtml, detailsHtml, wizardHtml } from '../network-ui.mjs';
import { plan } from '../network-plan.mjs';

const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();   // regex-ok: strips tags from our own HTML to read what a person would see, not language
const relay = { uri: 'relay:https://r.example', ok: true, label: 'r.example' }, store = { uri: 'jmap:api.fastmail.com', ok: true, label: 'Fastmail' };
const ids = { network: 'ABCD-1234', node: 'WXYZ-5678', networkShort: 'ABCD', nodeShort: 'WXYZ' };
const summary = (o = {}) => { const places = o.places || [relay], nodes = o.nodes || [{ id: 'a', nodeId: 'WXYZ-5678', self: true, role: 'node', name: 'amber fox' }]; return { ids, spaceName: 'Work', deviceName: 'amber fox', role: 'node', founder: true, mirror: false, audience: 'me', places, nodes, plan: plan({ places, nodes, people: 1, linked: true }), ...o }; };

test('every sentence a person can read avoids the technical words (the rule: say what we can do, not how it works)', () => {
  const words = allWords(); assert.ok(words.length > 60, `there is a lot of copy to check: ${words.length}`);
  for (const s of words) for (const bad of JARGON) assert.ok(!new RegExp(`\\b${bad.replace(' ', '\\s+')}\\b`, 'i').test(s), `"${bad}" in: ${s}`);   // regex-ok: a lint of our own fixed copy, not a reading of anyone's words
  assert.ok(words.some((s) => /locked/.test(s)), 'protected data is called locked');   // regex-ok: same
  for (const s of words) assert.ok(s.trim().length > 0 && !/undefined|\[object/.test(s), s);   // regex-ok: same
});

test('the checker itself can fail: a technical word in a sentence is found', () => {
  const found = (s) => JARGON.filter((bad) => new RegExp(`\\b${bad.replace(' ', '\\s+')}\\b`, 'i').test(s));   // regex-ok: a lint of our own fixed copy
  assert.deepEqual(found('Your data is encrypted with an API token.'), ['api', 'token'].sort((a, b) => JARGON.indexOf(a) - JARGON.indexOf(b)).concat(['encrypted']).sort((a, b) => JARGON.indexOf(a) - JARGON.indexOf(b)));
  assert.deepEqual(found('Your changes are locked on your device first.'), []); assert.deepEqual(found('It saves to your Fastmail folder.'), []);
});

test('the wizard offers a relay or a device that stays on, and nothing else', () => {
  assert.deepEqual(Object.keys(COPY.places).sort(), ['relay', 'server']);
  const closed = text(wizardHtml({ step: 'meet', who: 'me', meet: [] }, summary()));
  assert.match(closed, /Foldbase relay/); assert.match(closed, /A device that stays on/);
  assert.equal(wizardHtml({ step: 'meet', who: 'me', meet: [] }, summary()).split('wcard').length - 1, 2, 'exactly two cards, no provider that is gone');
  const open = text(wizardHtml({ step: 'meet', who: 'me', meet: ['relay'] }, summary()));
  assert.match(open, /Works for you and for other people/); assert.match(open, /Nothing to set up/);
  const server = text(wizardHtml({ step: 'meet', who: 'me', meet: ['server'] }, summary()));
  assert.match(server, /Nothing leaves your own devices/); assert.match(server, /It only helps while it is on/);
});

test('the steps go who, meet, done; the person cannot go on from a step until it is answered; and going back keeps what they chose', () => {
  assert.deepEqual(STEPS, ['who', 'meet', 'done']);
  let s = wizardStart(summary()); assert.deepEqual(s, { step: 'who', who: 'me', meet: [] }); assert.equal(wizardStart(summary({ audience: 'others' })).who, 'others');
  s = nextStep(s); assert.equal(s.step, 'meet'); assert.equal(canContinue(s), false); assert.equal(nextStep(s).step, 'meet', 'cannot go on with nothing chosen');
  s = { ...s, meet: toggle(s.meet, 'relay') }; assert.equal(canContinue(s), true); s = nextStep(s); assert.equal(s.step, 'done', 'no backup step: a private copy is added later, from Backup & Sharing');
  assert.equal(nextStep(s).step, 'done', 'done is the end');
  assert.equal(prevStep(s).step, 'meet'); assert.deepEqual(prevStep(s).meet, ['relay'], 'what was chosen is kept'); assert.equal(prevStep(prevStep(s)).step, 'who');
  assert.deepEqual(toggle(['a', 'b'], 'a'), ['b']); assert.deepEqual(toggle(['a'], 'b'), ['a', 'b']);
});

test('the choices a person sees: a dead drop or a device that stays on, and the rule in one place', () => {
  const meet = text(wizardHtml({ step: 'meet', who: 'me', meet: [] }, summary()));
  for (const w of ['Foldbase relay', 'A device that stays on', 'Dead drop', 'Server']) assert.ok(meet.includes(w), w);
  assert.ok(meet.includes(COPY.meet.rule) && meet.includes(COPY.meet.intro)); assert.match(meet, /Nobody has to keep everything/);   // regex-ok: reading our own rendered copy
  const server = text(wizardHtml({ step: 'meet', who: 'me', meet: ['server'] }, summary())); assert.ok(server.includes('It only helps while it is on.')); assert.match(server, /Leave Foldbase open in a browser/); assert.match(server, /command-line program/);   // regex-ok: reading our own rendered copy
  assert.equal(COPY.backup, undefined, 'no backup step remains in the wizard: a private copy is added from Backup & Sharing');
});

test('the last screen says in plain words what is set up and how it stands, and offers to add someone', () => {
  const s = summary({ places: [relay, { ...store, role: 'personal' }], nodes: [{ id: 'a', nodeId: 'WXYZ-5678', self: true, role: 'server', name: 'amber fox' }] });
  const t = text(wizardHtml({ step: 'done', who: 'me', meet: ['relay'] }, s));
  assert.match(t, /All set/); assert.match(t, /r\.example/); assert.match(t, /Dead drop/); assert.match(t, /Fastmail/); assert.match(t, /Personal storage/); assert.match(t, /amber fox/); assert.match(t, /Server/); assert.match(t, /Everyone can stay in sync/); assert.match(t, /Share everything by link/);   // regex-ok: reading our own rendered copy
  assert.ok(!/dead-drop|personal\b/.test(t.replace(/Personal storage/g, '')), 'the raw role names never show');   // regex-ok: reading our own rendered copy
  assert.match(text(wizardHtml({ step: 'done', who: 'me', meet: [] }, summary({ places: [], nodes: [] }))), /Nothing is set up yet/);   // regex-ok: reading our own rendered copy
});

test('the badge shows the short device ID and how things stand, and the window shows both IDs, where it is kept, who is in it, and how to add someone', () => {
  const b = badgeHtml(summary()); assert.match(b, /class="netbadge nb-ok"/); assert.ok(b.includes('>WXYZ<')); assert.ok(b.includes('WXYZ-5678'), 'the full node ID is in its tip'); assert.match(b, /openNetwork\(event\)/);   // regex-ok: reading our own rendered markup
  assert.match(badgeHtml(summary({ places: [], nodes: [], plan: plan({ linked: false }) })), /nb-solo/); assert.match(badgeHtml(summary({ places: [{ ...relay, role: 'personal' }], plan: plan({ places: [{ ...relay, role: 'personal' }], linked: true }) })), /nb-warn/);   // regex-ok: same
  const d = text(detailsHtml(summary({ nodes: [{ id: 'a', nodeId: 'WXYZ-5678', self: true, role: 'node', name: 'amber fox' }, { id: 'b', nodeId: 'QQQQ-9999', self: false, role: 'server', name: 'office mac' }] }), { link: 'https://app.example/#join=abc' }));
  for (const w of ['This network', 'ABCD-1234', 'WXYZ-5678', 'amber fox', 'This device', 'QQQQ-9999', 'office mac', 'Server', 'Where it is kept', 'r.example', 'Dead drop', 'Working', 'Share everything by link', 'Copy link']) assert.ok(d.includes(w), w);
  assert.ok(detailsHtml(summary(), { link: 'https://app.example/#join=abc' }).includes('value="https://app.example/#join=abc"'), 'the link is in a box to copy');
  assert.match(d, /share it only with people you trust/);   // regex-ok: reading our own rendered copy
  assert.match(detailsHtml(summary(), {}), /netMakeLink\(\)/, 'with no link yet there is a button to make one');   // regex-ok: reading our own rendered markup
});

test('a device that joined cannot add people or change the set-up, only see; and what a place or device says is escaped', () => {
  const g = text(detailsHtml(summary({ founder: false }), {})); assert.match(g, /Ask whoever made this network to add devices or people/); assert.ok(!/Set up network|Change set-up|Copy link/.test(g));   // regex-ok: reading our own rendered copy
  assert.ok(!/Set up network|Change set-up/.test(text(detailsHtml(summary({ mirror: true }), {}))), 'a view-only device does not change the set-up');   // regex-ok: same
  const evil = detailsHtml(summary({ places: [{ uri: 'relay:https://x.example', ok: true, label: '<img src=x onerror=alert(1)>' }], nodes: [{ id: 'a', nodeId: 'WXYZ-5678', self: true, role: 'node', name: '<b>x</b>' }] }), { link: '"><script>alert(2)</script>' });
  assert.ok(!/<img src=x|<script>|<b>x<\/b>/.test(evil), 'nothing from a name or a link is run');   // regex-ok: reading our own rendered markup
});

test('every button in the markup calls something the page defines, and these are all of them', () => {
  const html = [wizardHtml({ step: 'who', who: 'me', meet: [] }, summary()), wizardHtml({ step: 'meet', who: 'me', meet: ['relay', 'server'], serverHow: 'browser' }, summary()), wizardHtml({ step: 'done', who: 'me', meet: ['relay'] }, summary()), detailsHtml(summary(), { link: 'x' }), detailsHtml(summary(), {}), badgeHtml(summary())].join('\n');
  const called = new Set([...html.matchAll(/on(?:click|change)="([^"]+)"/g)].flatMap((m) => [...m[1].replace(/this\.\w+\(\)/g, '').matchAll(/([A-Za-z]+)\(/g)].map((x) => x[1])));   // regex-ok: finding the function names in our own markup
  assert.deepEqual([...called].sort(), ['besideOpen', 'closeM', 'netCopyLink', 'netMakeLink', 'netSendLink', 'openNetwork', 'openWizard', 'wizBack', 'wizNext', 'wizPick', 'wizServer']);
});

test('the network window says so when changes made elsewhere are missing from the places it is kept, and says nothing otherwise', () => {
  const none = text(detailsHtml(summary(), { link: '' })), some = text(detailsHtml({ ...summary(), missing: 2 }, { link: '' }));
  assert.ok(some.includes(COPY.details.missing)); assert.ok(!none.includes(COPY.details.missing));
  assert.deepEqual(JARGON.filter((bad) => new RegExp(`\\b${bad}\\b`, 'i').test(COPY.details.missing)), [], 'in plain words');   // regex-ok: a lint of our own fixed copy
});

test('the relay is for everyone, and the screen never warns about keeping it to yourself', () => {
  const open = text(wizardHtml({ step: 'meet', who: 'others', meet: ['relay'] }, summary()));
  assert.match(open, /Works for you and for other people/); assert.ok(!/only you|your own account/i.test(open), 'no keep-it-to-yourself warning on the relay');   // regex-ok: reading our own rendered copy
});
