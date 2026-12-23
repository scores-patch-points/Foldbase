// Devices as a place, second shape: no screens are shared. A card opens one of your own devices over the log —
// what it is looking at, answered in the background — and the viewer opens the same thing natively.
// Being marked yours is the consent (members(): the maker named this device theirs after comparing codes);
// unmarking revokes. No op touches the host's screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('Devices sits with the places: pinned, in the phone bar, and named everywhere the same', () => {
  assert.ok(page.includes(`h+=nav(U.sel==='net',"U.sel='net';render()",'broadcast','Devices')`), 'pinned after Browse');
  assert.ok(page.includes("const main=['chat','net','browser']"), 'in the phone bar between Chat and Browse');
  assert.ok(page.includes("push('Devices')") && page.includes("add('broadcast','Devices'") && page.includes("Devices:'net'"), 'breadcrumb, jump menu and search alias agree');
  assert.ok(page.includes('<div class="phead"><h1>Devices</h1>') && !page.includes('<h1>Network</h1>'), 'the section owns the name, not Network (the page says its name once, in its heading: the breadcrumb was removed on purpose, commit 996606c)');
});

test('the section leads with cards: this device plain, linked devices opening on tap, no sharing anywhere', () => {
  for (const fn of ['rmTopHtml', 'rmKnocksHtml', 'rmPoolHtml', 'rmCardsHtml', 'rmSessionHtml', 'openRemote', 'closeRemote', 'rmAskWhere', 'rmAnswer', 'rmReadTells', 'rmDriveKick', 'rmOpenHere']) assert.ok(page.includes(`function ${fn}(`), fn);
  assert.ok(page.includes('THIS DEVICE') && page.includes('LINKED DEVICES'), 'the two groups');
  assert.ok(page.includes('onclick="openRemote(') && page.includes('onclick="closeRemote()"') && page.includes('onclick="rmOpenHere()"'), 'a tap opens, End closes, Open here opens it here');
  assert.ok(page.includes('No other devices are linked.'), 'one device is not an empty screen');
  assert.ok(!page.includes('rmShare') && !page.includes('getDisplayMedia') && !page.includes('Share this screen') && !page.includes('This browser cannot share'), 'no share flow left');
});

test('the drive is background log entries between your own devices: where-asks, where-tells, nothing foreground', () => {
  assert.ok(page.includes("appendQ('remote-ask+'") && page.includes("appendQ('remote-tell+'"), 'asks and tells are log entries');
  assert.ok(page.includes("import('./remote-drive.mjs')") && !page.includes("import('./hyphae/pair.mjs')"), 'validation from the tested module; pairing from the space\u2019s own marks, not a second store');
  assert.ok(page.includes('ENGINE.members()') && page.includes('M.answerAsks') && page.includes('M.tellFor'), 'only marked devices answered, tells matched to asks');
  assert.ok(page.includes('<div class="gt">ASKED OF THIS DEVICE</div>') && page.includes('<div class="gt">ASKED OF OTHER DEVICES</div>'), 'arrivals and the pool journal show where they land');
  assert.ok(page.includes('not marked as yours yet'), 'an unmarked viewer is told how to merge, not left waiting');
  assert.ok(!page.includes('fb-remote-frame') && !page.includes('fb-remote-input') && !page.includes('ENGINE.live.on(rmOnLive)'), 'no live pixel/input channel left');
  assert.ok(page.includes("JSON.stringify({sel:U.sel,view:U.view||null})") && page.includes('ENGINE.sealFor(box,'), 'the answer is the host\'s own state, sealed to the asker: the log carries no readable attention trail');
  assert.ok(page.includes("t.result={sealed}") && !page.includes("result:{sel:U.sel"), 'never a plain sel/view in the tell');
  assert.ok(page.includes('It keeps its screen'), 'the screen says what the design promises');
});
