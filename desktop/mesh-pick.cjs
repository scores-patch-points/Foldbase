'use strict';
// Which Bluetooth radio, for the desktop app: Electron shows no list of its own, so a page's request ends with nothing unless this answers it.
// Only our own page is answered. One radio in reach is taken; of several, the person picks.
exports.wireMeshPick = function wireMeshPick(contents, { own, choose, wait = 3000, most = 30_000 }) {
  let now = null;
  contents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault();
    if (!own(contents)) return callback('');
    if (now) { now.devices = devices; now.answer = callback; }
    else {
      const it = now = { devices, answer: callback, asked: false, timer: null }, end = (id) => { if (now !== it) return; now = null; clearInterval(it.timer); it.answer(id); }, from = Date.now();
      let first = 0;
      it.timer = setInterval(async () => {
        if (it.asked) return;
        if (!it.devices.length) { if (Date.now() - from >= most) end(''); return; }
        first ||= Date.now(); if (Date.now() - first < wait) return;   // others may be about to be found
        if (it.devices.length === 1) return end(it.devices[0].deviceId);
        it.asked = true; const l = it.devices.slice(0, 8), i = await choose(l.map((d) => d.deviceName || d.deviceId)); end(l[i] ? l[i].deviceId : '');
      }, Math.min(250, wait || 1));
    }
  });
};
