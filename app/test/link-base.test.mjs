// A page on this computer never makes a link, a pairing code or a route that only this computer can open: another device could not use it.
// The page's own code is cut out of index.html and nearby-ui.js and run against stand-ins for where the page is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app = process.env.APP_DIR || new URL('..', import.meta.url).pathname;
const page = fs.readFileSync(app + '/index.html', 'utf8'), nearby = fs.readFileSync(app + '/nearby-ui.js', 'utf8');
const between = (text, from, to) => { const a = text.indexOf(from), b = text.indexOf(to, a); assert.ok(a >= 0 && b > a, `${from} is no longer there`); return text.slice(a, b); };
const baseCode = between(page, 'function onThisComputer(', "const NO_LINK='") + page.slice(page.indexOf("const NO_LINK='"), page.indexOf('\n', page.indexOf("const NO_LINK='")));
const joinCode = between(nearby, 'function joinUrl(', '\n}\n') + '\n}\n' + between(nearby, 'let nearbyAskWanted', '/** keep the card');   // a link for a phone may ask for Bluetooth
const at = (url, routes, shell, priv) => {
  const u = new URL(url), win = { EODB_ROUTES: routes, EODB_SHELL: shell };
  const cx = { location: { hostname: u.hostname, origin: u.origin, pathname: u.pathname }, window: win, URL, String, localStorage: { getItem: (k) => (k === 'eodb-private' && priv ? 'on' : null) } };
  return vm.runInNewContext(`${baseCode}\n${joinCode}\n({ onThisComputer, DEFAULT_ROUTES, linkBase, NO_LINK, joinUrl })`, cx);
};
const HOSTED = ['relay:https://hosted.example.workers.dev'];

test('a page on the web links at its own address and routes through itself', () => {
  const p = at('https://app.example.org/app/', undefined);
  assert.equal(p.onThisComputer(), false);
  assert.deepEqual([...p.DEFAULT_ROUTES], ['relay:https://app.example.org']);
  assert.equal(p.linkBase(), 'https://app.example.org/app/');
  assert.equal(p.joinUrl('eodb-join:1:abc'), 'https://app.example.org/app/#join=eodb-join:1:abc');
});

test('every way of saying this computer is this computer', () => {
  for (const url of ['http://localhost:8890/', 'http://127.0.0.1:8852/', 'http://[::1]:8000/', 'http://my.localhost:3000/']) assert.equal(at(url, undefined).onThisComputer(), true, url);
});

test('a page on this computer with no relay of its own makes no route and no link', () => {
  const p = at('http://127.0.0.1:8890/', undefined);
  assert.deepEqual([...p.DEFAULT_ROUTES], []);
  assert.equal(p.linkBase(), null);
  assert.throws(() => p.joinUrl('eodb-join:1:abc'), /runs on this computer only/);
});

test('a page on this computer links at the hosted address of its https relay, never at itself', () => {
  const p = at('http://127.0.0.1:8890/', HOSTED);
  assert.deepEqual([...p.DEFAULT_ROUTES], HOSTED);
  assert.equal(p.linkBase(), 'https://hosted.example.workers.dev/');
  assert.equal(p.joinUrl('eodb-join:1:abc', 'p'), 'https://hosted.example.workers.dev/#p=eodb-join:1:abc');
});

test('a copy set to one of our relays sends other devices to foldbase.org, never to a relay, which has no app or an old one', () => {
  for (const set of ['https://eodb.prometheoid.workers.dev', 'https://foldbase.prometheoid.workers.dev', 'https://hyphae.social/relay', 'https://matrix.foldbase.org/relay']) {
    const p = at('http://127.0.0.1:8890/', ['relay:' + set]), all = [...p.DEFAULT_ROUTES];
    assert.equal(p.linkBase(), 'https://foldbase.org/', set); assert.equal(p.joinUrl('eodb-join:1:abc'), 'https://foldbase.org/#join=eodb-join:1:abc');
    assert.deepEqual(all.slice(0, 3), ['relay:https://matrix.foldbase.org/relay', 'relay:https://hyphae.social/relay', 'mailbox:https://matrix.foldbase.org']); assert.equal(all.filter((r) => r.startsWith('nostr:wss://')).length, 5, 'and the public introducers'); assert.ok(!all.some((r) => r.includes('workers.dev')));
    assert.deepEqual([...at('http://127.0.0.1:8890/', ['relay:' + set], undefined, true).DEFAULT_ROUTES], all.slice(0, 3), 'none run by others while "Use no outside services" is on');
  }
  assert.deepEqual([...at('http://127.0.0.1:8890/', HOSTED).DEFAULT_ROUTES], HOSTED, 'a copy set to its own relay is sent nowhere else');
});

test('a relay that is not https, or is a mailbox, is not an address another device can open', () => {
  assert.equal(at('http://localhost:8890/', ['relay:http://192.168.1.5:8852']).linkBase(), null);
  assert.equal(at('http://localhost:8890/', ['mailbox:https://mail.example.org#token']).linkBase(), null);
  assert.equal(at('http://localhost:8890/', ['relay:http://127.0.0.1:8862', ...HOSTED]).linkBase(), 'https://hosted.example.workers.dev/');
});

test('the Android app keeps its own kind of link', () => {
  assert.equal(at('http://127.0.0.1:8890/', undefined, true).joinUrl('eodb-join:1:abc'), 'https://foldbase.org/link.html#join=eodb-join:1:abc');
});

test('no link, pairing code or file link is still built from this page\'s own address', () => {
  assert.ok(!page.includes("location.origin+location.pathname+'#"), 'index.html builds a link from its own address');
  assert.ok(!nearby.includes('location.origin + location.pathname'), 'nearby-ui.js builds a link from its own address');
  assert.ok(page.includes('const relayAt=origin=>FILES_ONLY[origin]||origin;'), 'a files-only host is sent on to its relay');
  assert.ok(page.includes('relay:\'+relayAt(location.origin)]'), 'a page not on this computer still routes through itself (through relayAt, which sends a files-only host on to its relay and leaves any other as it is)');
});

