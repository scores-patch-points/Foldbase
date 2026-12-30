// Unlinking a device is offered where the devices are: the Devices page, to the device that made the network, with one button for each device that holds a way in.
// What would show it wrong: the list only in Settings; a Remove button shown to a device that joined; a button that removes without asking, or removes another device.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, `markers: ${a}`); return page.slice(i, j); };
const code = cut('const pastKey=', '/* ---- sending links to people') + cut('function removeAsk(pub){', '/* who was given access, and when') + cut('async function removeNow(pub){', 'function removeAsk(pub){');

function app({ role = 'founder', yes = true, same = [] } = {}) {
  const asked = [], removed = [];
  const devices = [{ id: 'aa', pub: 'pub-phone', name: 'Phone', mirror: true, ready: true }, { id: 'bb', pub: 'pub-laptop', name: 'Laptop', mirror: false, ready: true }];
  const ctx = vm.createContext({
    DA: { linkedDevices: () => devices.map((d) => ({ id: d.id, pub: d.pub, name: d.name })), lines: () => [] }, nicks: () => ({}), deviceTitle: (x) => x.name, ago: () => '', localStorage: { getItem: () => null, setItem() {} },
    U: {}, D: {}, ENGINE: { role, rootPub: 'ROOT', sharing: true, devices: () => devices, letInBy: () => [], sameLink: () => devices.filter((d) => same.includes(d.pub)), removeDevices: async (p) => { removed.push(...p); }, stopSharing: async () => {} },
    esc: (x) => String(x), ic: () => '', personName: (d) => d.name, deviceScopeSuffix: () => '', nearbyRemovalNote: () => '',
    confirm: (m) => { asked.push(m); return typeof yes === 'function' ? yes(m) : yes; }, alert() {}, render() {}, refreshLog() {}, fold: () => ({}),
  });
  vm.runInContext(code, ctx);
  return { asked, removed, run: (s) => vm.runInContext(s, ctx) };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

test('each linked device has a Remove button, and a device that joined sees the list without one', () => {
  const html = app().run('vDevices()');
  for (const [name, pub] of [['Phone', 'pub-phone'], ['Laptop', 'pub-laptop']]) assert.ok(html.includes(name) && html.includes(`removeAsk('${pub}')">Remove</button>`), name);
  const guest = app({ role: 'guest' }).run('vDevices()'); assert.ok(guest.includes('Phone') && guest.includes('Laptop') && !guest.includes('removeAsk(') && !guest.includes('stopSharing('));
  assert.equal(app({ role: 'solo' }).run('vDevices()'), '');
});

test('it asks first, naming the device; yes unlinks that one and no other, and no unlinks nothing', async () => {
  const a = app(); a.run("removeAsk('pub-phone')"); await settle();
  assert.ok(a.asked[0].startsWith('Remove "Phone"?'));
  assert.deepEqual(a.removed, ['pub-phone']);
  const b = app({ yes: false }); b.run("removeAsk('pub-phone')"); await settle();
  assert.deepEqual(b.removed, []);
});

test('another device that came in by the same link is named, and removed too only on a yes of its own', async () => {
  const same = ['pub-laptop'], a = app({ same }); a.run("removeAsk('pub-phone')"); await settle();
  assert.equal(a.asked.length, 2); assert.ok(a.asked[1].includes('Laptop')); assert.deepEqual(a.removed, ['pub-phone', 'pub-laptop']);
  const b = app({ same, yes: (m) => m.startsWith('Remove "') }); b.run("removeAsk('pub-phone')"); await settle();
  assert.deepEqual(b.removed, ['pub-phone']);
});

test('on the Devices page each device’s card has it, for the device that made the network and for no other', () => {
  const cards = (role) => {
    const ctx = vm.createContext({
      U: {}, ENGINE: { role, mirror: false, devicePub: 'me', deviceName: 'This', devices: () => [{ pub: 'pub-phone', name: 'Phone', mirror: true, ready: true }] },
      esc: (x) => String(x), ic: () => '', personName: (d) => d.name, nodeLabel: (x) => x, PIM: () => ({ helpers: [] }),
    });
    vm.runInContext(cut('function rmCardsHtml(){', 'function rmSessionHtml(){'), ctx);
    return vm.runInContext('rmCardsHtml()', ctx);
  };
  assert.ok(cards('founder').includes(`removeAsk('pub-phone')">Remove</button>`));
  for (const role of ['guest', 'solo']) assert.ok(cards(role).includes('Phone') && !cards(role).includes('removeAsk('), role);
});
