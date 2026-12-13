// Devices as a place: pinned in the sidebar and the phone bar, cards for every device, a tap opening its screen.
// The session runs over the direct device link and writes nothing; the host shares only while it says so and applies
// inputs only while sharing, so nobody drives a screen that is not being shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('Devices sits with the places: pinned, in the phone bar, and named everywhere the same', () => {
  assert.ok(page.includes(`h+=nav(U.sel==='net',"U.sel='net';render()",'broadcast','Devices')`), 'pinned after Browse');
  assert.ok(page.includes("const main=['chat','net','browser']"), 'in the phone bar between Chat and Browse');
  assert.ok(page.includes("push('Devices')") && page.includes("add('broadcast','Devices'") && page.includes("Devices:'net'"), 'breadcrumb, jump menu and search alias agree');
  assert.ok(page.includes("crumb(ic('broadcast')+' Devices')"), 'the section owns the name, not Network');
});

test('the section leads with cards: this device with its share switch, linked devices that open on tap', () => {
  for (const fn of ['rmTopHtml', 'rmCardsHtml', 'rmSessionHtml', 'openRemote', 'closeRemote', 'rmShare']) assert.ok(page.includes(`function ${fn}(`), fn);
  assert.ok(page.includes('THIS DEVICE') && page.includes('LINKED DEVICES'), 'the two groups');
  assert.ok(page.includes('onclick="openRemote(') && page.includes('onclick="closeRemote()"') && page.includes('onclick="rmShare()"'), 'a tap opens, End closes, the switch shares');
  assert.ok(page.includes('No other devices are linked.'), 'one device is not an empty screen');
  assert.ok(page.includes('id="rmimg"') && page.includes('onclick="rmTap(event)"') && page.includes('id="rminput"'), 'the session shows the picture and takes taps and typing');
});

test('the session protocol is five small live notes, and the host end is gated on sharing', () => {
  for (const k of ['fb-remote-join', 'fb-remote-leave', 'fb-remote-state', 'fb-remote-frame', 'fb-remote-input']) assert.ok(page.includes(`'${k}'`), k);
  assert.ok(page.includes('ENGINE.live.on(rmOnLive)') && page.includes('rmBoot()'), 'bound once per engine, beside presence');
  assert.ok(page.includes('if(!RM.sharing||!RM.video)return'), 'nobody drives a screen that is not being shown');
  assert.ok(page.includes("import('./remote-input.mjs')") && page.includes("import('./remote-page.mjs')"), 'inputs are validated and applied by the tested modules, not inline copies');
  assert.ok(page.includes('getDisplayMedia') && page.includes("c.toDataURL('image/jpeg',0.6)"), 'sharing is a real gesture, frames are small JPEGs');
  assert.ok(page.includes('nobody watching: capture nothing, send nothing') && page.includes('!RM.gotFrame'), 'quiet when unwatched, honest when unreachable');
});
