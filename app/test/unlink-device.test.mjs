// Unlinking a device is offered where the devices are: the Devices page, to the device that made the network, with one button for each device that holds a way in.
// What would show it wrong: the list only in Settings; the list shown to a device that joined; a button that removes without asking, or removes another device.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, `markers: ${a}`); return page.slice(i, j); };
const code = cut('function vDevices(){', 'function copyLink(){') + cut('function removeAsk(pub){', '/* who was given access, and when') + cut('async function removeNow(pub){', 'function removeAsk(pub){');

function app({ role = 'founder', yes = true } = {}) {
  const asked = [], removed = [];
  const devices = [{ id: 'aa', pub: 'pub-phone', name: 'Phone', mirror: true, ready: true }, { id: 'bb', pub: 'pub-laptop', name: 'Laptop', mirror: false, ready: true }];
  const ctx = vm.createContext({
    U: {}, D: {}, ENGINE: { role, sharing: true, devices: () => devices, letInBy: () => [], removeDevices: async (p) => { removed.push(...p); }, stopSharing: async () => {} },
    esc: (x) => String(x), ic: () => '', personName: (d) => d.name, deviceScopeSuffix: () => '', nearbyRemovalNote: () => '',
    confirm: (m) => { asked.push(m); return yes; }, alert() {}, render() {}, refreshLog() {}, fold: () => ({}),
  });
  vm.runInContext(code, ctx);
  return { asked, removed, run: (s) => vm.runInContext(s, ctx) };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

test('each linked device has an Unlink button, and a device that joined is shown none', () => {
  const html = app().run('vDevices()');
  for (const [name, pub] of [['Phone', 'pub-phone'], ['Laptop', 'pub-laptop']]) assert.ok(html.includes(name) && html.includes(`removeAsk('${pub}')">Unlink</button>`), name);
  assert.equal(app({ role: 'guest' }).run('vDevices()'), '');
});

test('it asks first, naming the device; yes unlinks that one and no other, and no unlinks nothing', async () => {
  const a = app(); a.run("removeAsk('pub-phone')"); await settle();
  assert.ok(a.asked[0].startsWith('Unlink "Phone"?'));
  assert.deepEqual(a.removed, ['pub-phone']);
  const b = app({ yes: false }); b.run("removeAsk('pub-phone')"); await settle();
  assert.deepEqual(b.removed, []);
});

test('the Devices page draws the list, for the device that made the network', () => {
  assert.ok(cut('function vNetwork(){', 'function markMirror(').includes("if(ENGINE.role==='founder'&&!ENGINE.mirror&&ENGINE.devices().length)h+=vDevices();"));
});
