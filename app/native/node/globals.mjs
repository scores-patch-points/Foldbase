// Buffer and process, as far as a read uses them
const te = new TextEncoder(), td = new TextDecoder('utf-8', { ignoreBOM: true }), l1 = new TextDecoder('latin1');
class Buf extends Uint8Array {
  static alloc(n, fill) { const b = new Buf(n); if (fill) b.fill(fill); return b; }
  static allocUnsafe(n) { return new Buf(n); }
  static from(x, a, b) {
    if (typeof x === 'string') { const e = String(a ?? 'utf8').toLowerCase(); if (e === 'hex') return Buf.from(x.match(/../g)?.map((h) => parseInt(h, 16)) ?? []); if (e === 'base64' || e === 'base64url') return Buf.from(Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))); if (e === 'latin1' || e === 'binary') return Buf.from(Uint8Array.from(x, (c) => c.charCodeAt(0))); const u = te.encode(x); return new Buf(u.buffer, u.byteOffset, u.length); }
    if (x instanceof ArrayBuffer || (globalThis.SharedArrayBuffer && x instanceof SharedArrayBuffer)) return new Buf(x, a ?? 0, b ?? x.byteLength - (a ?? 0));
    const u = new Buf(x.length); u.set(x); return u;
  }
  static concat(list, n = list.reduce((s, x) => s + x.length, 0)) { const out = new Buf(n); let at = 0; for (const x of list) { out.set(x.subarray(0, n - at), at); at += x.length; if (at >= n) break; } return out; }
  static isBuffer(x) { return x instanceof Buf; }
  static byteLength(s, e) { return typeof s === 'string' ? Buf.from(s, e).length : s.byteLength; }
  toString(e = 'utf8', from = 0, to = this.length) { const v = this.subarray(from, to); e = e.toLowerCase(); if (e === 'hex') return Array.from(v, (x) => x.toString(16).padStart(2, '0')).join(''); if (e === 'base64' || e === 'base64url') { let s = ''; for (let i = 0; i < v.length; i += 8192) s += String.fromCharCode(...v.subarray(i, i + 8192)); s = btoa(s); return e === 'base64url' ? s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : s; } if (e === 'latin1' || e === 'binary') return l1.decode(v.slice()); return td.decode(v.buffer instanceof ArrayBuffer ? v : v.slice()); }
  equals(o) { return this.length === o.length && this.every((x, i) => x === o[i]); }
  dv() { return new DataView(this.buffer, this.byteOffset, this.byteLength); }
  readUInt8(o = 0) { return this[o]; }
  readUInt16LE(o = 0) { return this.dv().getUint16(o, true); }
  readUInt32LE(o = 0) { return this.dv().getUint32(o, true); }
  readUInt32BE(o = 0) { return this.dv().getUint32(o); }
  readInt32LE(o = 0) { return this.dv().getInt32(o, true); }
  readBigUInt64LE(o = 0) { return this.dv().getBigUint64(o, true); }
  writeUInt32LE(x, o = 0) { this.dv().setUint32(o, x, true); return o + 4; }
  slice(a, b) { return this.subarray(a, b); }
  copy(t, at = 0, from = 0, to = this.length) { const v = this.subarray(from, Math.min(to, from + t.length - at)); t.set(v, at); return v.length; }
  write(str, at = 0, len, enc) { if (typeof at === 'string') { enc = at; at = 0; } else if (typeof len === 'string') { enc = len; len = undefined; } const b = Buf.from(str, enc), n = Math.min(b.length, len ?? this.length - at, this.length - at); this.set(b.subarray(0, n), at); return n; }
  indexOf(v, from = 0, enc) { if (typeof v === 'number') return super.indexOf(v, from); const n = typeof v === 'string' ? Buf.from(v, enc) : v; for (let i = from < 0 ? this.length + from : from; i + n.length <= this.length; i++) { let j = 0; while (j < n.length && this[i + j] === n[j]) j++; if (j === n.length) return i; } return -1; }
  includes(v, from, enc) { return this.indexOf(v, from, enc) >= 0; }
  compare(o) { const n = Math.min(this.length, o.length); for (let i = 0; i < n; i++) if (this[i] !== o[i]) return this[i] < o[i] ? -1 : 1; return Math.sign(this.length - o.length); }
  static compare(a, b) { return Buf.prototype.compare.call(a, b); }
}
for (const [name, set, width] of [['UInt8', 'Uint8', 1], ['Int8', 'Int8', 1], ['UInt16', 'Uint16', 2], ['Int16', 'Int16', 2], ['UInt32', 'Uint32', 4], ['Int32', 'Int32', 4], ['Float', 'Float32', 4], ['Double', 'Float64', 8], ['BigUInt64', 'BigUint64', 8], ['BigInt64', 'BigInt64', 8]]) for (const [end, little] of width === 1 ? [['', true]] : [['LE', true], ['BE', false]]) {
  Buf.prototype['read' + name + end] = function (o = 0) { return this.dv()['get' + set](o, little); };
  Buf.prototype['write' + name + end] = function (x, o = 0) { this.dv()['set' + set](o, x, little); return o + width; };
}
globalThis.Buffer = Buf;
const t0 = performance.now();
globalThis.process = { env: {}, versions: { node: '24.0.0' }, version: 'v24.0.0', platform: 'linux', arch: 'arm64', pid: 1, argv: ['node', '/inst/worker'], execArgv: [], execPath: '/inst/node', cwd: () => '/inst', on() { return this; }, once() { return this; }, off() { return this; }, emitWarning() {}, exit(c) { throw new Error(`exit ${c}`); }, nextTick: (f, ...a) => queueMicrotask(() => f(...a)), uptime: () => (performance.now() - t0) / 1000, hrtime: Object.assign(() => [0, 0], { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }), memoryUsage: () => ({ rss: 0, heapUsed: 0 }), stdout: { write: (s) => (console.log(s), true), on() {} }, stderr: { write: (s) => (console.warn(s), true), on() {} } };
