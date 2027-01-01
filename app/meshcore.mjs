// meshcore.mjs: a MeshCore LoRa radio, spoken to by the page itself. MeshCore is a mesh of small radios that pass text on for each other (TennMesh in Tennessee
// is one). The radio is a "companion": it keeps its own key, does its own encryption, and answers short binary frames over Bluetooth. Written from the frames of
// MeshCore companion v1.19.0 (github.com/meshcore-dev/MeshCore, MIT). Browser-safe, and nothing is fetched.
//   link  = { send(bytes) -> promise, onData(f), onClose(f), close() }       bluetoothLink() makes one; a test makes its own
//   radio = await openRadio(link)      { info, channels, nodes(), heard, next(), sendChannel(), sendNode(), ... }
// Nothing here transmits by itself: only sendChannel, sendNode and announce do.
const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { ignoreBOM: true });
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16));
const u32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const upToNul = (b) => { const i = b.indexOf(0); return dec.decode(i < 0 ? b : b.subarray(0, i)); };
const join = (...p) => { const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { out.set(x, i); i += x.length; } return out; };

export const UART = { service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e', write: '6e400002-b5a3-f393-e0a9-e50e24dcca9e', notify: '6e400003-b5a3-f393-e0a9-e50e24dcca9e' };
export const TEXT_BYTES = 160;   // the firmware's MAX_TEXT_LEN. On a channel the radio's own name and ": " come out of it, and what is over is cut without a word
/** To one person less fits than the radio will send. Their radio hands it to their app in one Bluetooth notification with 16 bytes before the text, and an ESP32 radio cuts a notification, without
 *  a word, at its MTU less 3: 176 - 3 (MAX_FRAME_SIZE, SerialBLEInterface.cpp, v1.19.0; BLECharacteristic::notify). So 157 bytes of text come through. */
export const NOTIFY = 173, HEAD = 16;
/** networks whose settings are published. TennMesh: tennmesh.com/settings and /channels, read 2026-12-31 */
export const NETWORKS = { tennmesh: { name: 'TennMesh', where: 'Tennessee', freq: 910.525, bw: 62.5, sf: 7, cr: 5, channels: ['#tenntalk', '#test', '#tn-east', '#tn-middle', '#tn-west'] } };
/** the network whose radio settings these are, or ''. The coding rate is the sender's own choice: radios with different ones still hear each other */
export const networkOf = (i) => Object.keys(NETWORKS).find((k) => { const n = NETWORKS[k]; return n.freq === i.freq && n.bw === i.bw && n.sf === i.sf; }) || '';
export const bytesOf = (text) => enc.encode(text).length;
/** how many bytes of text fit in one message: always one under what comes through, so that a message that fills a notification is known to be cut */
export const roomFor = (peer, name) => (peer.startsWith('c:') ? TEXT_BYTES - bytesOf(name) - 2 : NOTIFY - HEAD) - 1;
/** text as a radio carries it: it stops at a zero, and drops a message that holds another control letter without telling anyone */
export const carried = (text) => [...String(text).toWellFormed().replaceAll('\r\n', '\n').replaceAll('\r', '\n')].filter((c) => c >= ' ' || c === '\n' || c === '\t').join('').trim();

const KINDS = ['', 'person', 'repeater', 'room', 'sensor'];
const PACKETS = ['request', 'answer', 'message', 'receipt', 'announcement', 'channel message', 'channel data', 'request', 'path', 'trace', 'several', 'control'];
const ERRORS = { 1: 'it does not know that command', 2: 'it has no such channel or person', 3: 'it is full', 4: 'it is busy', 5: 'its storage failed', 6: 'it did not accept that' };

/** one frame from the radio -> { t, ... }, or null for one that is cut short. What is not known here is { t: 'other' } */
export function readFrame(b) {
  if (!b.length) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), c = b[0], need = (n) => b.length >= n, hops = (x) => (x === 255 ? 0 : x & 63);
  switch (c) {
    case 0: return { t: 'ok' };
    case 1: return { t: 'error', why: ERRORS[b[1]] || 'it refused' };
    case 2: return { t: 'nodes' };
    case 3: case 0x8a: return need(148) ? { t: c === 3 ? 'node' : 'met', node: { key: hex(b.subarray(1, 33)), kind: KINDS[b[33]] || '', hops: b[35] === 255 ? null : b[35] & 63, name: upToNul(b.subarray(100, 132)), at: v.getUint32(132, true) * 1000, lat: v.getInt32(136, true) / 1e6, lon: v.getInt32(140, true) / 1e6 } } : null;
    case 4: return { t: 'nodes-end' };
    case 5: return need(58) ? { t: 'self', power: b[2], key: hex(b.subarray(4, 36)), freq: v.getUint32(48, true) / 1000, bw: v.getUint32(52, true) / 1000, sf: b[56], cr: b[57], name: dec.decode(b.subarray(58)) } : null;
    case 6: return need(10) ? { t: 'sent', ack: hex(b.subarray(2, 6)), wait: v.getUint32(6, true) } : null;
    case 7: case 16: { const o = c === 16 ? 4 : 1, skip = b[o + 7] === 2 ? 4 : 0;   // a signed post in a room: its writer's four bytes come first
      return need(o + 12 + skip) ? { t: 'message', from: hex(b.subarray(o, o + 6)), hops: hops(b[o + 6]), sentAt: v.getUint32(o + 8, true) * 1000, text: upToNul(b.subarray(o + 12 + skip)), ...(b.length >= NOTIFY ? { cut: true } : {}), ...(c === 16 ? { snr: v.getInt8(1) / 4 } : {}) } : null; }
    case 8: case 17: { const o = c === 17 ? 4 : 1;
      return need(o + 7) ? { t: 'message', channel: b[o], hops: hops(b[o + 1]), sentAt: v.getUint32(o + 3, true) * 1000, text: upToNul(b.subarray(o + 7)), ...(c === 17 ? { snr: v.getInt8(1) / 4 } : {}) } : null; }
    case 10: return { t: 'none' };
    case 13: return need(80) ? { t: 'device', channels: b[3], model: upToNul(b.subarray(20, 60)), version: upToNul(b.subarray(60, 80)) } : { t: 'device', channels: 0, model: '', version: '' };
    case 18: return need(50) ? { t: 'channel', i: b[1], name: upToNul(b.subarray(2, 34)), used: b.subarray(34, 50).some((x) => x) } : null;   // the channel's secret is not carried further
    case 27: return { t: 'message', data: true };   // a channel's binary data: taken from the queue, not text
    case 0x81: return need(33) ? { t: 'route', key: hex(b.subarray(1, 33)) } : null;
    case 0x80: return need(33) ? { t: 'again', key: hex(b.subarray(1, 33)) } : null;
    case 0x82: return need(5) ? { t: 'ack', ack: hex(b.subarray(1, 5)) } : null;
    case 0x83: return { t: 'waiting' };
    case 0x88: { if (!need(5)) return null; const p = b.subarray(3), i = (p[0] & 3) === 0 || (p[0] & 3) === 3 ? 5 : 1;   // a route with a region code has four bytes more
      return p.length > i ? { t: 'heard', snr: v.getInt8(1) / 4, rssi: v.getInt8(2), what: PACKETS[(p[0] >> 2) & 15] || 'packet', hops: p[i] & 63, bytes: p.length } : null; }
    default: return { t: 'other', c };
  }
}

/** start talking to the radio on `link`. `wait`: how long one answer may take. The first may take `firstWait`: the person may be typing the radio's PIN. */
export async function openRadio(link, { wait = 8000, firstWait = 75_000, now = Date.now, onChange = () => {} } = {}) {
  const nodes = new Map(), heard = { count: 0, at: 0, last: [] }, acks = new Map(), early = new Set(), channels = [];
  let info = {}, asked = null, line = Promise.resolve(), closed = false, waiting = true, listing = null;
  const meet = (n) => nodes.set(n.key, { ...nodes.get(n.key), ...n });
  link.onData((raw) => {
    const f = readFrame(raw); if (!f) return;
    if (f.t === 'heard') { heard.count++; heard.at = now(); heard.last = [{ ...f, at: heard.at }, ...heard.last].slice(0, 30); return onChange('heard'); }
    if (f.t === 'met') { meet({ ...f.node, seen: now() }); return onChange('nodes'); }
    if (f.t === 'route') { ask([30, ...unhex(f.key)], ['node']).then((x) => { meet(x.node); onChange('nodes'); }, () => {}); return; }      // the radio learned a way to them: what it knows is asked again
    if (f.t === 'again') { if (nodes.has(f.key)) meet({ key: f.key, seen: now() }); return onChange('nodes'); }
    if (f.t === 'waiting') { waiting = true; return onChange('waiting'); }
    if (f.t === 'ack') { const a = acks.get(f.ack); if (a) a(true); else { early.add(f.ack); if (early.size > 50) early.delete(early.values().next().value); } return; }   // a receipt can come before the answer that names it
    if (raw[0] >= 0x80 || !asked) return;       // told, not asked: it must not be taken for an answer
    if (listing && (f.t === 'nodes' || f.t === 'node')) { if (f.node) listing(f.node); return asked.more(); }
    if (f.t === 'error') return asked.no(new Error(`The radio said no: ${f.why}.`));
    if (asked.want.includes(f.t)) asked.ok(f);
  });
  link.onClose(() => { closed = true; if (asked) asked.no(new Error('The radio is not connected.')); for (const a of acks.values()) a(false); onChange('closed'); });

  /** one command at a time: an answer does not say which command it is for */
  const ask = (bytes, want, ms = wait) => { const turn = line.then(() => new Promise((yes, no) => {
    if (closed) return no(new Error('The radio is not connected.'));
    let t; const end = (f) => (x) => { clearTimeout(t); asked = null; f(x); }, late = () => { asked.no(new Error('The radio did not answer.')); link.close(); };   // an answer that came later would be taken for the next one's
    asked = { want, ok: end(yes), no: end(no), more: () => { clearTimeout(t); t = setTimeout(late, ms); } }; asked.more();
    const mine = asked; Promise.resolve().then(() => link.send(Uint8Array.from(bytes))).catch((e) => { if (asked === mine) asked.no(e); });
  })); line = turn.catch(() => {}); return turn; };

  const self = async (ms) => { const { t, ...s } = await ask([1, 3, ...enc.encode('      Foldbase')], ['self'], ms); info = { ...info, ...s }; };
  try {
    await self(firstWait);
    const { t, channels: max, ...d } = await ask([22, 3], ['device']); info = { ...info, ...d };
    await ask([6, ...u32(Math.floor(now() / 1000))], ['ok']).catch(() => {});       // its clock; it refuses to go back, which is fine
    for (let i = 0; i < (max || 8); i++) { let c; try { c = await ask([31, i], ['channel']); } catch (e) { if (closed) throw e; break; } channels[i] = { name: c.name, used: c.used && !!c.name }; }
    listing = meet; await ask([4], ['nodes-end']); listing = null;
  } catch (e) { listing = null; link.close(); throw e; }

  const nodeOf = (prefix) => { const l = [...nodes.keys()].filter((k) => k.startsWith(prefix)); return l.length === 1 ? l[0] : ''; };
  return {
    get info() { return info; }, get channels() { return channels.filter((c) => c.used).map((c) => c.name); }, heard, get closed() { return closed; },
    nodes: () => [...nodes.values()].sort((a, b) => (b.seen || b.at) - (a.seen || a.at)),
    nodeName: (key) => nodes.get(key)?.name || '',
    get waiting() { return waiting; },
    /** the next message the radio holds, or null. It is then out of the radio: write it down before asking for another */
    async next() {
      const f = await ask([10], ['message', 'none']);
      if (f.t === 'none') { waiting = false; return null; }
      if (f.data) return { skip: true };
      if (f.channel === undefined) return { peer: `n:${nodeOf(f.from) || f.from}`, who: nodes.get(nodeOf(f.from))?.name || '', text: f.text, hops: f.hops, snr: f.snr, sentAt: f.sentAt, ...(f.cut ? { cut: true } : {}) };
      const i = f.text.indexOf(': '), c = channels[f.channel];   // on a channel the writer's name is the start of the text: the firmware's own form, and anyone can write any name there
      return { peer: `c:${c && c.name || `channel ${f.channel}`}`, who: i > 0 ? f.text.slice(0, i) : '', text: i > 0 ? f.text.slice(i + 2) : f.text, hops: f.hops, snr: f.snr, sentAt: f.sentAt };
    },
    /** to everyone on a channel. Resolves when the radio has taken it: a channel gives no receipt */
    async sendChannel(name, text) {
      const i = channels.findIndex((c) => c.used && c.name === name); if (i < 0) throw new Error(`The radio is not on ${name}.`);
      if (bytesOf(text) > roomFor('c:', info.name)) throw new Error('Too long for one radio message.');
      await ask([3, 0, i, ...u32(Math.floor(now() / 1000)), ...enc.encode(text)], ['ok']); return { got: null };
    },
    /** to one person, encrypted for them by the radio. `at`: the second it is sent, which goes along. `got`: their radio said it came */
    async sendNode(key, text, at = Math.floor(now() / 1000)) {
      if (!nodes.has(key)) throw new Error('The radio has not heard of them yet.');
      if (bytesOf(text) > roomFor('n:')) throw new Error('Too long for one radio message.');
      const s = await ask([2, 0, 0, ...u32(at), ...unhex(key.slice(0, 12)), ...enc.encode(text)], ['sent']);
      if (early.delete(s.ack)) return { got: true };
      const got = await new Promise((ok) => { const t = setTimeout(() => ok(false), Math.min(Math.max(s.wait, 1000), 60_000)); acks.set(s.ack, (x) => { clearTimeout(t); ok(x); }); });
      acks.delete(s.ack); return { got };
    },
    /** tell the mesh this radio's name and key, so that others can write to it */
    announce: () => ask([7, 1], ['ok']),
    async setName(name) { const n = enc.encode(name.trim()); if (!n.length || n.length > 31) throw new Error('A radio name has 1 to 31 letters.'); await ask([8, ...n], ['ok']); await self(); onChange('info'); },
    async setRadio({ freq, bw, sf, cr }) { await ask([11, ...u32(Math.round(freq * 1000)), ...u32(Math.round(bw * 1000)), sf, cr], ['ok']); await self(); onChange('info'); },   // read back, not assumed
    /** join a #channel. Its key is made from its name, so anyone who knows the name can read it */
    async joinChannel(name) {
      if (name[0] !== '#' || bytesOf(name) > 31 || name.length < 2) throw new Error('A channel is # and a name, like #test.');
      if (channels.some((c) => c.used && c.name === name)) return;
      const i = channels.findIndex((c) => !c.used); if (i < 0) throw new Error('The radio has no room for another channel.');
      const key = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(name))).subarray(0, 16);
      await ask(join([32, i], enc.encode(name), new Uint8Array(32 - bytesOf(name)), key), ['ok']); channels[i] = { name, used: true }; onChange('info');
    },
    close() { link.close(); },
  };
}

/** a Bluetooth link to `device` (from navigator.bluetooth.requestDevice). The system asks for the PIN on the radio's screen the first time. */
export async function bluetoothLink(device) {
  const data = [], shut = []; let done = false;
  const ended = () => { if (done) return; done = true; device.removeEventListener('gattserverdisconnected', ended); for (const f of shut) f(); };
  device.addEventListener('gattserverdisconnected', ended);
  try {
    const s = await (await device.gatt.connect()).getPrimaryService(UART.service), out = await s.getCharacteristic(UART.write), from = await s.getCharacteristic(UART.notify);
    from.addEventListener('characteristicvaluechanged', (e) => { const v = e.target.value, b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice(); for (const f of data) f(b); });
    await from.startNotifications();
    return { send: (b) => out.writeValueWithResponse(b), onData: (f) => data.push(f), onClose: (f) => (done ? f() : shut.push(f)), close: () => { if (device.gatt.connected) device.gatt.disconnect(); ended(); } };
  } catch (e) { ended(); if (device.gatt.connected) device.gatt.disconnect(); throw e; }
}
/** the browser's own list of radios nearby. Must follow a press. */
export const pickRadio = (bt = navigator.bluetooth) => bt.requestDevice({ filters: [{ namePrefix: 'MeshCore-' }, { services: [UART.service] }], optionalServices: [UART.service] });
