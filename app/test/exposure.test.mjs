// exposure.mjs: who can see what, computed and drawn as strings. What matters here is what could mislead:
// the headline counts every holder, a mirror and a guest are placed in the right group, an assistant always
// reads everything, and each provider is named from its route and can never read content.
import test from 'node:test';
import assert from 'node:assert';
import { exposure, exposureCard } from '../exposure.mjs';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

test('a solo space: only this device, no provider group, honest headline', () => {
  const m = exposure({ role: 'solo' });
  assert.equal(m.solo, true);
  assert.match(m.headline.title, /Only this device/);
  const full = m.groups.find((g) => g.title.includes('CHANGES EVERYTHING'));
  assert.equal(full.actors.length, 1);
  assert.equal(full.actors[0].name, 'This device');
  assert.equal(m.groups.filter((g) => g.title.includes('LOCKED COPY')).length, 0);
});

test('a founder with devices: everyone reads everything, grouped by whether they can change', () => {
  const m = exposure({ role: 'founder', devices: [{ name: 'Phone', mirror: false }, { name: 'Kitchen', mirror: true }, { name: 'Claude', mirror: true, assistant: true }] });
  assert.match(m.headline.title, /4 holders/);
  const full = m.groups.find((g) => g.title.includes('CHANGES EVERYTHING'));
  const ro = m.groups.find((g) => g.title.includes('CHANGES NOTHING'));
  assert.equal(full.actors.map((a) => a.name).join(','), 'This device,Phone');
  assert.equal(ro.actors.map((a) => a.name).join(','), 'Kitchen,Claude');
});

test('this device is a mirror: it reads everything and changes nothing', () => {
  const m = exposure({ role: 'founder', mirror: true });
  const ro = m.groups.find((g) => g.title.includes('CHANGES NOTHING'));
  assert.equal(ro.actors[0].name, 'This device');
  assert.equal(ro.actors[0].change, 'View only');
});

test('a guest reads everything too, and says it joined', () => {
  const m = exposure({ role: 'guest' });
  const full = m.groups.find((g) => g.title.includes('CHANGES EVERYTHING'));
  assert.equal(full.actors[0].name, 'This device');
  assert.match(full.actors[0].about, /Joined/);
});

test('providers are named from their route and can never read content', () => {
  const m = exposure({ role: 'founder', routes: [{ uri: 'filen:foldbase' }, { uri: 'outlook:o' }, { uri: 'jmap:api.fastmail.com' }, { uri: 'relay:https://relay.example' }] });
  const p = m.groups.find((g) => g.title.includes('LOCKED COPY'));
  assert.deepEqual(p.actors.map((a) => a.name), ['Your Filen', 'Your Microsoft 365 mail', 'Your Fastmail', 'relay.example']);
  for (const a of p.actors) {
    assert.equal(a.level, 'locked');
    assert.equal(a.change, 'Nothing');
    assert.match(a.read, /locked bytes/);
  }
});

test('a Matrix server holds only locked bytes and promises no deletion', () => {
  const m = exposure({ role: 'founder', routes: [{ uri: 'matrix:hyphae.social' }] });
  const p = m.groups.find((g) => g.title.includes('LOCKED COPY'));
  assert.deepEqual(p.actors.map((a) => a.name), ['Your Matrix server (hyphae.social)']);
  assert.match(p.actors[0].about, /locked bytes/);
  assert.match(p.actors[0].about, /never comes back/);
});

test('an assistant reads everything and says where it goes', () => {
  const m = exposure({ role: 'founder', devices: [{ name: 'Claude', mirror: true, assistant: true }] });
  const ro = m.groups.find((g) => g.title.includes('CHANGES NOTHING'));
  const a = ro.actors.find((x) => x.name === 'Claude');
  assert.match(a.about, /AI service/);
  assert.equal(a.change, 'View only');
});

test('an assistant allowed to change can change values but not delete', () => {
  const m = exposure({ role: 'founder', devices: [{ name: 'Claude', mirror: false, assistant: true }] });
  const full = m.groups.find((g) => g.title.includes('CHANGES EVERYTHING'));
  const a = full.actors.find((x) => x.name === 'Claude');
  assert.equal(a.change, 'Can add and change, not delete');
});

test('the card escapes names and shows the three questions plainly', () => {
  const html = exposureCard({ role: 'founder', devices: [{ name: '<Phone>', mirror: false }] }, { esc, ic: () => '' });
  assert.ok(!html.includes('<Phone>'));
  assert.ok(html.includes('&lt;Phone&gt;'));
  assert.ok(html.includes('READS AND CHANGES EVERYTHING'));
  assert.ok(html.includes('Can change'));
});
