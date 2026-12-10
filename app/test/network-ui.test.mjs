// The words and screens for setting up a network. The rule for the words: say what a person can do, not how it works underneath. Gmail is explained in three plain steps, and nothing technical is read
// unless the person goes on to set it up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COPY, JARGON, allWords, STEPS, wizardStart, canContinue, nextStep, prevStep, toggle, badgeHtml, detailsHtml, wizardHtml } from '../network-ui.mjs';
import { plan } from '../network-plan.mjs';

const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();   // regex-ok: strips tags from our own HTML to read what a person would see, not language
const relay = { uri: 'relay:https://r.example', ok: true, label: 'r.example' }, gdrive = { uri: 'gdrive:x', ok: true, label: 'Google Drive' };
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
  assert.deepEqual(found('Your changes are locked on your device first.'), []); assert.deepEqual(found('It saves to your Gmail label.'), []);
});

test('Gmail is explained in three plain steps, with what to expect, and the setup is only offered once it is chosen', () => {
  const closed = text(wizardHtml({ step: 'meet', who: 'me', meet: [], backup: null }, summary()));
  assert.match(closed, /Gmail/); assert.match(closed, /Keep your data in your own Gmail/); assert.ok(!/their own label/.test(closed), 'the explanation waits until Gmail is picked');   // regex-ok: reading our own rendered copy
  const open = text(wizardHtml({ step: 'meet', who: 'me', meet: ['gmail'], backup: null }, summary()));
  for (const s of COPY.places.gmail.how) assert.ok(open.includes(s), s); assert.equal(COPY.places.gmail.how.length, 3);
  assert.match(open, /their own label in your Gmail/); assert.match(open, /skip your inbox/); assert.match(open, /nothing in them can be read/); assert.match(open, /find the pieces in All Mail/); assert.match(open, /read and change the mail in that Gmail/); assert.match(open, /they can delete it/); assert.match(open, /signed in to the same Gmail/);
  assert.match(open, /Microsoft 365 and Fastmail work the same way/); assert.match(open, /about five minutes, once/); assert.match(open, /Set up Gmail/);   // regex-ok: reading our own rendered copy
  assert.ok(!/API|app ID|token|OAuth|project/i.test(open), 'none of the setup steps are read yet');   // regex-ok: a lint of our own copy
  const done = text(wizardHtml({ step: 'meet', who: 'me', meet: ['gmail'], backup: null }, summary(), { gmail: true })); assert.match(done, /Already set up/); assert.ok(!/Set up Gmail/.test(done));   // regex-ok: reading our own rendered copy
});

test('Gmail and Google Drive say honestly that they are your own account: with other people in the network, the screen says what else to use', () => {
  const me = text(wizardHtml({ step: 'meet', who: 'me', meet: ['gmail', 'drive'], backup: null }, summary())), others = text(wizardHtml({ step: 'meet', who: 'others', meet: ['gmail', 'drive'], backup: null }, summary()));
  assert.ok(!me.includes(COPY.places.gmail.onlyYou), 'nothing to warn about when it is just you');
  const one = (id) => text(wizardHtml({ step: 'meet', who: 'others', meet: [id], backup: null }, summary())), count = (s, x) => s.split(x).length - 1;
  assert.equal(count(one('gmail'), COPY.places.gmail.onlyYou), 1, 'said once for Gmail'); assert.equal(count(one('drive'), COPY.places.drive.onlyYou), 1, 'and once for Drive'); assert.equal(count(one('relay'), COPY.places.gmail.onlyYou), 0, 'and not for the relay, which does reach other people'); assert.equal(count(one('server'), COPY.places.gmail.onlyYou), 0);
  assert.match(others, /Foldbase relay or a device that stays on/);   // regex-ok: reading our own rendered copy
});

test('the steps go who, meet, backup, done; the person cannot go on from a step until it is answered; and going back keeps what they chose', () => {
  assert.deepEqual(STEPS, ['who', 'meet', 'backup', 'done']);
  let s = wizardStart(summary()); assert.deepEqual(s, { step: 'who', who: 'me', meet: [], backup: null }); assert.equal(wizardStart(summary({ audience: 'others' })).who, 'others');
  s = nextStep(s); assert.equal(s.step, 'meet'); assert.equal(canContinue(s), false); assert.equal(nextStep(s).step, 'meet', 'cannot go on with nothing chosen');
  s = { ...s, meet: toggle(s.meet, 'relay') }; assert.equal(canContinue(s), true); s = nextStep(s); assert.equal(s.step, 'backup'); assert.equal(canContinue(s), true, 'a backup is optional');
  s = nextStep(s); assert.equal(s.step, 'done'); assert.equal(nextStep(s).step, 'done', 'done is the end');
  assert.equal(prevStep(prevStep(s)).step, 'meet'); assert.deepEqual(prevStep(prevStep(s)).meet, ['relay'], 'what was chosen is kept'); assert.equal(prevStep(prevStep(prevStep(prevStep(s)))).step, 'who');
  assert.deepEqual(toggle(['a', 'b'], 'a'), ['b']); assert.deepEqual(toggle(['a'], 'b'), ['a', 'b']);
});

test('the choices a person sees: a dead drop or a device that stays on, a backup that is optional, and the rule in one place', () => {
  const meet = text(wizardHtml({ step: 'meet', who: 'me', meet: [], backup: null }, summary()));
  for (const w of ['Foldbase relay', 'Gmail', 'Google Drive', 'A device that stays on', 'Dead drop', 'Server']) assert.ok(meet.includes(w), w);
  assert.ok(meet.includes(COPY.meet.rule) && meet.includes(COPY.meet.intro)); assert.match(meet, /Nobody has to keep everything/);   // regex-ok: reading our own rendered copy
  const server = text(wizardHtml({ step: 'meet', who: 'me', meet: ['server'], backup: null }, summary())); assert.ok(server.includes('It only helps while it is on.')); assert.match(server, /Leave Foldbase open in a browser/); assert.match(server, /command-line program/);   // regex-ok: reading our own rendered copy
  const backup = text(wizardHtml({ step: 'backup', who: 'me', meet: ['relay'], backup: null }, summary())); assert.match(backup, /Keep a private backup too\?/); assert.match(backup, /No backup for now/); assert.match(backup, /Nothing depends on it/);   // regex-ok: reading our own rendered copy
});

test('the last screen says in plain words what is set up and how it stands, and offers to add someone', () => {
  const s = summary({ places: [relay, { ...gdrive, role: 'personal' }], nodes: [{ id: 'a', nodeId: 'WXYZ-5678', self: true, role: 'server', name: 'amber fox' }] });
  const t = text(wizardHtml({ step: 'done', who: 'me', meet: ['relay'], backup: 'drive' }, s));
  assert.match(t, /All set/); assert.match(t, /r\.example/); assert.match(t, /Dead drop/); assert.match(t, /Google Drive/); assert.match(t, /Personal storage/); assert.match(t, /amber fox/); assert.match(t, /Server/); assert.match(t, /Everyone can stay in sync/); assert.match(t, /Add a device or person/);   // regex-ok: reading our own rendered copy
  assert.ok(!/dead-drop|personal\b/.test(t.replace(/Personal storage/g, '')), 'the raw role names never show');   // regex-ok: reading our own rendered copy
  assert.match(text(wizardHtml({ step: 'done', who: 'me', meet: [], backup: null }, summary({ places: [], nodes: [] }))), /Nothing is set up yet/);   // regex-ok: reading our own rendered copy
});

test('the badge shows the short device ID and how things stand, and the window shows both IDs, where it is kept, who is in it, and how to add someone', () => {
  const b = badgeHtml(summary()); assert.match(b, /class="netbadge nb-ok"/); assert.ok(b.includes('>WXYZ<')); assert.ok(b.includes('WXYZ-5678'), 'the full node ID is in its tip'); assert.match(b, /openNetwork\(event\)/);   // regex-ok: reading our own rendered markup
  assert.match(badgeHtml(summary({ places: [], nodes: [], plan: plan({ linked: false }) })), /nb-solo/); assert.match(badgeHtml(summary({ places: [{ ...relay, role: 'personal' }], plan: plan({ places: [{ ...relay, role: 'personal' }], linked: true }) })), /nb-warn/);   // regex-ok: same
  const d = text(detailsHtml(summary({ nodes: [{ id: 'a', nodeId: 'WXYZ-5678', self: true, role: 'node', name: 'amber fox' }, { id: 'b', nodeId: 'QQQQ-9999', self: false, role: 'server', name: 'office mac' }] }), { link: 'https://app.example/#join=abc' }));
  for (const w of ['This network', 'ABCD-1234', 'WXYZ-5678', 'amber fox', 'This device', 'QQQQ-9999', 'office mac', 'Server', 'Where it is kept', 'r.example', 'Dead drop', 'Working', 'Add a device or person', 'Copy link']) assert.ok(d.includes(w), w);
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
  const html = [wizardHtml({ step: 'who', who: 'me', meet: [], backup: null }, summary()), wizardHtml({ step: 'meet', who: 'me', meet: ['relay', 'gmail', 'drive', 'server'], serverHow: 'browser', backup: null }, summary()), wizardHtml({ step: 'backup', who: 'me', meet: ['relay'], backup: null }, summary()), wizardHtml({ step: 'done', who: 'me', meet: ['relay'], backup: null }, summary()), detailsHtml(summary(), { link: 'x' }), detailsHtml(summary(), {}), badgeHtml(summary())].join('\n');
  const called = new Set([...html.matchAll(/on(?:click|change)="([^"]+)"/g)].flatMap((m) => [...m[1].replace(/this\.\w+\(\)/g, '').matchAll(/([A-Za-z]+)\(/g)].map((x) => x[1])));   // regex-ok: finding the function names in our own markup
  assert.deepEqual([...called].sort(), ['besideOpen', 'closeM', 'netCopyLink', 'netMakeLink', 'netSendLink', 'openNetwork', 'openWizard', 'wizBack', 'wizNext', 'wizPick', 'wizServer', 'wizSetup']);
});

test('the network window says so when changes made elsewhere are missing from the places it is kept, and says nothing otherwise', () => {
  const none = text(detailsHtml(summary(), { link: '' })), some = text(detailsHtml({ ...summary(), missing: 2 }, { link: '' }));
  assert.ok(some.includes(COPY.details.missing)); assert.ok(!none.includes(COPY.details.missing));
  assert.deepEqual(JARGON.filter((bad) => new RegExp(`\\b${bad}\\b`, 'i').test(COPY.details.missing)), [], 'in plain words');   // regex-ok: a lint of our own fixed copy
});

test('Gmail and Google Drive both warn against several people signing in to one account: any of them can delete everyone\u2019s data, and the screen says what to use instead', () => {
  for (const id of ['gmail', 'drive']) {
    const open = text(wizardHtml({ step: 'meet', who: 'me', meet: [id], backup: null }, summary())), closed = text(wizardHtml({ step: 'meet', who: 'me', meet: [], backup: null }, summary()));
    assert.ok(open.includes(COPY.places[id].shared), `${id}: shown once it is picked, even when it is only you`); assert.ok(!closed.includes(COPY.places[id].shared), `${id}: not before`);
    assert.match(COPY.places[id].shared, /any of them can delete everyone/); assert.match(COPY.places[id].shared, /Foldbase relay or a device that stays on/);   // regex-ok: reading our own copy
    assert.deepEqual(JARGON.filter((bad) => new RegExp(`\\b${bad}\\b`, 'i').test(COPY.places[id].shared)), [], 'in plain words');   // regex-ok: a lint of our own fixed copy
  }
});
