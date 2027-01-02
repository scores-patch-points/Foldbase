// Buffer and process, as far as a read uses them
const te = new TextEncoder(), td = new TextDecoder('utf-8', { ignoreBOM: true }), l1 = { decode(v) { let s = ''; for (let i = 0; i < v.length; i += 8192) s += String.fromCharCode(...v.subarray(i, i + 8192)); return s; } };   // a browser's "latin1" decoder is windows-1252, which is not the same for 0x80 to 0x9f
class Buf extends Uint8Array {
  static alloc(n, fill) { const b = new Buf(n); if (fill) b.fill(fill); return b; }
  static allocUnsafe(n) { return new Buf(n); }
  static from(x, a, b) {
    if (typeof x === 'string') { const e = String(a ?? 'utf8').toLowerCase(); if (e === 'hex') return Buf.from(x.match(/../g)?.map((h) => parseInt(h, 16)) ?? []); if (e === 'base64' || e === 'base64url') return Buf.from(Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))); if (/^(utf-?16le|ucs-?2)$/.test(e)) return Buf.from(Uint8Array.from({ length: x.length * 2 }, (_, i) => (i & 1 ? x.charCodeAt(i >> 1) >> 8 : x.charCodeAt(i >> 1) & 255))); if (e === 'latin1' || e === 'binary' || e === 'ascii') return Buf.from(Uint8Array.from({ length: x.length }, (_, i) => x.charCodeAt(i))); const u = te.encode(x); return new Buf(u.buffer, u.byteOffset, u.length); }
    if (x instanceof ArrayBuffer || (globalThis.SharedArrayBuffer && x instanceof SharedArrayBuffer)) return new Buf(x, a ?? 0, b ?? x.byteLength - (a ?? 0));
    const u = new Buf(x.length); u.set(x); return u;
  }
  static concat(list, n = list.reduce((s, x) => s + x.length, 0)) { const out = new Buf(n); let at = 0; for (const x of list) { out.set(x.subarray(0, n - at), at); at += x.length; if (at >= n) break; } return out; }
  static isBuffer(x) { return x instanceof Buf; }
  static byteLength(s, e) { return typeof s === 'string' ? Buf.from(s, e).length : s.byteLength; }
  toString(e = 'utf8', from = 0, to = this.length) { const v = this.subarray(from, to); e = e.toLowerCase(); if (e === 'hex') return Array.from(v, (x) => x.toString(16).padStart(2, '0')).join(''); if (e === 'base64' || e === 'base64url') { let s = ''; for (let i = 0; i < v.length; i += 8192) s += String.fromCharCode(...v.subarray(i, i + 8192)); s = btoa(s); return e === 'base64url' ? s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : s; } if (e === 'latin1' || e === 'binary') return l1.decode(v); if (e === 'ascii') return l1.decode(v.map((x) => x & 127)); if (/^(utf-?16le|ucs-?2)$/.test(e)) { let s = ''; for (let i = 0; i + 1 < v.length; i += 2) s += String.fromCharCode(v[i] | v[i + 1] << 8); return s; } return td.decode(v.buffer instanceof ArrayBuffer ? v : v.slice()); }
  readUIntBE(o, n) { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + this[o + i]; return v; }
  readUIntLE(o, n) { let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + this[o + i]; return v; }
  writeUIntBE(v, o, n) { for (let i = n - 1; i >= 0; i--) { this[o + i] = v % 256; v = Math.floor(v / 256); } return o + n; }
  writeUIntLE(v, o, n) { for (let i = 0; i < n; i++) { this[o + i] = v % 256; v = Math.floor(v / 256); } return o + n; }
  latin1Slice(a, b) { return this.toString('latin1', a, b); }
  utf8Slice(a, b) { return this.toString('utf8', a, b); }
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
  lastIndexOf(v, from = this.length, enc) { if (typeof v === 'number') return super.lastIndexOf(v, from); const n = typeof v === 'string' ? Buf.from(v, enc) : v; for (let i = Math.min(from < 0 ? this.length + from : from, this.length - n.length); i >= 0; i--) { let j = 0; while (j < n.length && this[i + j] === n[j]) j++; if (j === n.length) return i; } return -1; }
  fill(v, from = 0, to = this.length, enc) { if (typeof from === 'string') { enc = from; from = 0; } if (typeof v === 'number') return super.fill(v, from, to); const n = typeof v === 'string' ? Buf.from(v, enc) : v; if (!n.length) return super.fill(0, from, to); for (let i = from; i < to; i++) this[i] = n[(i - from) % n.length]; return this; }
  includes(v, from, enc) { return this.indexOf(v, from, enc) >= 0; }
  // the ranges are Node's: (the other, its start, its end, this one's start, this one's end). Left out of account, the dictionary compared its whole 80 MB with itself at every clash and no newly added word was ever found
  compare(o, oFrom = 0, oTo = o.length, from = 0, to = this.length) { const n = to - from, m = oTo - oFrom, k = Math.min(n, m); for (let i = 0; i < k; i++) { const a = this[from + i], b = o[oFrom + i]; if (a !== b) return a < b ? -1 : 1; } return Math.sign(n - m); }
  static compare(a, b) { return Buf.prototype.compare.call(a, b); }
}
for (const [name, set, width] of [['UInt8', 'Uint8', 1], ['Int8', 'Int8', 1], ['UInt16', 'Uint16', 2], ['Int16', 'Int16', 2], ['UInt32', 'Uint32', 4], ['Int32', 'Int32', 4], ['Float', 'Float32', 4], ['Double', 'Float64', 8], ['BigUInt64', 'BigUint64', 8], ['BigInt64', 'BigInt64', 8]]) for (const [end, little] of width === 1 ? [['', true]] : [['LE', true], ['BE', false]]) {
  Buf.prototype['read' + name + end] = function (o = 0) { return this.dv()['get' + set](o, little); };
  Buf.prototype['write' + name + end] = function (x, o = 0) { this.dv()['set' + set](o, x, little); return o + width; };
}
globalThis.Buffer = Buf;
const t0 = performance.now();
globalThis.process = { env: {}, versions: { node: '24.0.0' }, version: 'v24.0.0', platform: 'linux', arch: 'arm64', pid: 1, argv: ['node', '/inst/worker'], execArgv: [], execPath: '/inst/node', cwd: () => '/inst', on() { return this; }, once() { return this; }, off() { return this; }, emitWarning() {}, exit(c) { throw new Error(`exit ${c}`); }, nextTick: (f, ...a) => queueMicrotask(() => f(...a)), uptime: () => (performance.now() - t0) / 1000, hrtime: Object.assign(() => [0, 0], { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }), memoryUsage: () => ({ rss: 0, heapUsed: 0 }), stdout: { write: (s) => (console.log(s), true), on() {} }, stderr: { write: (s) => (console.warn(s), true), on() {} } };
