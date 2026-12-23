// modem.mjs: frames as sound. Pure arithmetic on samples: no network, no device, no clock. Each frame is a short sweep (so the listener finds where it
// starts, whatever came before), then symbols; in each symbol every group of 16 tones sounds exactly one, which says 4 bits. Tone edges are ramped so
// nothing clicks. Frames carry Reed-Solomon parity (rs.mjs) for misheard bytes, and the fountain (fountain.mjs) makes up for frames lost whole.
// MEASURED ONLY IN SIMULATION (app/test/offline.test.mjs): no rate or range is claimed for a real room.
import { rsEncode, rsDecode } from './rs.mjs';
import { OVERHEAD } from './fountain.mjs';

const SPACING = 46.875;                      // Hz between tones = 1 / the analysed window
const GUARD = 256 / 48000, WINDOW = 1024 / 48000, TAIL = 192 / 48000, RAMP = 192 / 48000;
const GAP = 0.01, LEAD = 0.02;
export const MODES = Object.freeze({
  audible: { name: 'audible', base: 1500, groups: 8, block: 96, parity: 32, sweep: [2000, 6000, 0.04], top: 7500 },
  ultra: { name: 'ultra', base: 18000, groups: 2, block: 48, parity: 16, sweep: [18000, 19500, 0.08], top: 19500 },   // near-ultrasonic. Many people under 30 can hear some of it, and so can pets
});
export const frameBytes = (mode) => mode.block + OVERHEAD;
const symbols = (mode) => Math.ceil(((frameBytes(mode) + mode.parity) * 2) / mode.groups);
export const frameSeconds = (mode) => mode.sweep[2] + GAP + symbols(mode) * (GUARD + WINDOW + TAIL) + LEAD;
export const supports = (mode, rate) => rate >= 2 * mode.top + 2000;

function sweep(mode, rate) {
  const [f0, f1, secs] = mode.sweep, n = Math.round(secs * rate), out = new Float32Array(n), ramp = Math.round(0.005 * rate);
  for (let i = 0; i < n; i++) {
    const t = i / rate, edge = Math.min(1, i / ramp, (n - 1 - i) / ramp);
    out[i] = Math.sin(2 * Math.PI * (f0 * t + (f1 - f0) * t * t / (2 * secs))) * 0.5 * (1 - Math.cos(Math.PI * edge));
  }
  return out;
}

/** one frame (frameBytes(mode) long) as samples at `rate` */
export function modulate(frame, mode, rate) {
  if (frame.length !== frameBytes(mode)) throw new Error('a frame of another size');
  const code = rsEncode(frame, mode.parity), out = new Float32Array(Math.ceil(frameSeconds(mode) * rate));
  const head = sweep(mode, rate); for (let i = 0; i < head.length; i++) out[i] = head[i] * 0.6;
  const symLen = (GUARD + WINDOW + TAIL) * rate, len = Math.floor(symLen), ramp = Math.round(RAMP * rate), amp = 0.8 / mode.groups;
  const nibble = (i) => (i >> 1 < code.length ? (i & 1 ? code[i >> 1] & 15 : code[i >> 1] >> 4) : 0);
  for (let s = 0, k = 0; s < symbols(mode); s++) {
    const at = head.length + Math.round(GAP * rate + s * symLen);
    for (let g = 0; g < mode.groups; g++, k++) {
      const w = 2 * Math.PI * (mode.base + (g * 16 + nibble(k)) * SPACING) / rate, phase = (g * g * Math.PI) / mode.groups;
      for (let i = 0; i < len && at + i < out.length; i++) {
        const edge = Math.min(1, i / ramp, (len - 1 - i) / ramp);
        out[at + i] += amp * 0.5 * (1 - Math.cos(Math.PI * edge)) * Math.sin(w * i + phase);
      }
    }
  }
  return out;
}

function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j |= b;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (inverse ? 2 : -2) * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = i, h = i + len / 2; k < i + len / 2; k++, h++) {
        const vr = re[h] * cr - im[h] * ci, vi = re[h] * ci + im[h] * cr;
        re[h] = re[k] - vr; im[h] = im[k] - vi; re[k] += vr; im[k] += vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
const power = (x, from, n, hz, rate) => {   // Goertzel
  const c = 2 * Math.cos(2 * Math.PI * hz / rate); let a = 0, b = 0;
  for (let i = 0; i < n; i++) { const y = x[from + i] + c * a - b; b = a; a = y; }
  return a * a + b * b - c * a * b;
};

/** listens for one mode. push(samples) returns the frames heard whole (each frameBytes(mode) long, parity already applied). */
export function demodulator(mode, rate) {
  if (!supports(mode, rate)) throw new Error(`sound at ${rate} samples a second cannot carry ${mode.name}`);
  const tmpl = sweep(mode, rate), M = tmpl.length, N = 1 << Math.ceil(Math.log2(M * 4)), step = N - M + 1;
  const Tr = new Float64Array(N), Ti = new Float64Array(N); Tr.set(tmpl); fft(Tr, Ti, false);
  const Tn = Math.sqrt(tmpl.reduce((s, v) => s + v * v, 0));
  const symLen = (GUARD + WINDOW + TAIL) * rate, W = Math.round(WINDOW * rate), lead = Math.round(GUARD * 0.8 * rate);
  const need = M + Math.ceil(GAP * rate + symbols(mode) * symLen);
  let buf = new Float32Array(0), searched = 0, starts = [], skipTo = 0;
  const stats = { sweeps: 0, frames: 0, bad: 0 };
  function search() {
    while (searched + N <= buf.length) {
      const re = new Float64Array(N), im = new Float64Array(N);
      for (let i = 0; i < N; i++) re[i] = buf[searched + i];
      fft(re, im, false);
      for (let i = 0; i < N; i++) { const a = re[i], b = im[i]; re[i] = a * Tr[i] + b * Ti[i]; im[i] = b * Tr[i] - a * Ti[i]; }
      fft(re, im, true);
      let energy = 0; for (let i = 0; i < M; i++) energy += buf[searched + i] ** 2;
      for (let i = 0; i < step; i++) {
        const score = energy > 1e-7 ? Math.abs(re[i] / N) / (Math.sqrt(energy) * Tn) : 0, at = searched + i;
        if (score > 0.35 && at >= skipTo) {
          const last = starts[starts.length - 1];
          if (last && at - last.at < M) { if (score > last.score) { last.at = at; last.score = score; skipTo = 0; } }
          else { starts.push({ at, score }); stats.sweeps++; }
        }
        energy += (buf[at + M] || 0) ** 2 - buf[at] ** 2;
      }
      searched += step;
    }
  }
  function read(at) {
    const bytes = new Uint8Array(frameBytes(mode) + mode.parity), first = at + M + GAP * rate;
    for (let s = 0, k = 0; s < symbols(mode); s++) {
      const from = Math.round(first + s * symLen) + lead;
      for (let g = 0; g < mode.groups; g++, k++) {
        let best = 0, most = -1;
        for (let v = 0; v < 16; v++) { const p = power(buf, from, W, mode.base + (g * 16 + v) * SPACING, rate); if (p > most) { most = p; best = v; } }
        if (k >> 1 < bytes.length) bytes[k >> 1] |= k & 1 ? best : best << 4;
      }
    }
    return rsDecode(bytes, mode.parity);
  }
  return {
    stats,
    push(samples) {
      const next = new Float32Array(buf.length + samples.length); next.set(buf); next.set(samples, buf.length); buf = next;
      search();
      const out = [];
      // a start is read once no later, stronger one can replace it and its whole frame is here
      while (starts.length && buf.length >= starts[0].at + need && searched >= starts[0].at + M) {
        const f = read(starts.shift().at);
        if (f) { out.push(f); stats.frames++; } else stats.bad++;
      }
      const cut = Math.min(searched, starts.length ? starts[0].at : searched);
      if (cut > rate) { buf = buf.slice(cut); searched -= cut; skipTo = Math.max(0, skipTo - cut); starts = starts.map((s) => ({ ...s, at: s.at - cut })); }
      return out;
    },
  };
}

/** how strongly one tone stands out of what was heard around it (about 1 = not at all): for "can this device hear what it plays?" */
export function toneStrength(x, rate, hz) {
  const n = Math.min(x.length, 4096), from = x.length - n;
  const around = [-600, -450, -300, 300, 450, 600].map((d) => power(x, from, n, hz + d, rate)).sort((a, b) => a - b)[3];
  return power(x, from, n, hz, rate) / (around + 1e-9);
}
