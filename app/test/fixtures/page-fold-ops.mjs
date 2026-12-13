// The operations the page's fold handles, drawn at random, shared by the tests that run the fold against an oracle (page-fold.test.mjs, page-fold-incremental.test.mjs): ids come from small pools so that they
// repeat (a second table of the same id, a block id that is already in the document, an `after` that is not there), and some ops are withdrawals or deletions for good of anything earlier.
export const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/** one op and body drawn from R, given the log so far (L, for what a withdrawal can point at); null when it draws a withdrawal and there is nothing to withdraw */
export function randomOp(R, L) {
  const int = (k) => Math.floor(R() * k), pick = (a) => a[int(a.length)];
  const T = () => `t${int(4)}`, F = () => `f${int(5)}`, Rw = () => `r${int(7)}`, D = () => `d${int(4)}`, Bk = () => `b${int(6)}`;
  const r = R();
  if (r < 0.06) return ['tb+', { id: T(), ws: pick(['w1', 'w2', 'w9']), name: 'T' + int(9), std: null }];         // ids repeat: a second table of the same id
  if (r < 0.12) return ['fld+', { tb: T(), id: F(), n: 'N' + int(9), t: 'text' }];
  if (r < 0.19) return ['row+', { tb: T(), id: R() < 0.3 ? `rsub_${int(3)}` : Rw(), v: { a: int(9) } }];
  if (r < 0.24) return ['rows+', { tb: T(), rows: Array.from({ length: 1 + int(3) }, () => ({ id: Rw(), v: { a: int(9) } })), src: { name: 's' } }];
  if (r < 0.40) return ['cell=', { tb: T(), rid: Rw(), fid: F(), v: 'v' + L.length }];
  if (r < 0.43) return ['fld=', { tb: T(), id: F(), set: { n: 'R' + int(9) } }];
  if (r < 0.45) return ['tb=', { id: T(), name: 'Renamed' + int(9) }];
  if (r < 0.47) return ['ws=', { id: pick(['w1', 'w2']), name: 'Ws' + int(9) }];
  if (r < 0.50) return ['doc+', { id: D(), ws: 'w1', title: 'Doc' + int(9), kind: pick(['doc', 'note', 'sheet']) }];
  if (r < 0.53) return ['doc=', { id: D(), title: 'Title' + int(9), pinned: R() < 0.5, labels: ['x'] }];
  if (r < 0.62) { const b = { doc: D(), id: R() < 0.2 ? 'b0' : `b${int(60)}`, t: 'p', x: 'text' + int(9) }; if (R() < 0.6) b.after = pick([Bk(), 'zz']); return ['blk+', b]; }   // some ids repeat, some `after` is missing
  if (r < 0.72) return ['blk=', { doc: D(), id: R() < 0.5 ? 'b0' : `b${int(60)}`, x: 'edit' + L.length, ...(R() < 0.3 ? { done: true } : {}) }];
  if (r < 0.75) return ['blkm=', { doc: D(), id: `b${int(60)}`, after: R() < 0.5 ? `b${int(60)}` : undefined }];
  if (r < 0.77) return ['cmt+', { doc: D(), id: 'c' + int(3), text: 'hi' }];
  if (r < 0.79) return ['cmt=', { doc: D(), id: 'c' + int(3), resolved: true }];
  if (r < 0.80) return ['share+', { doc: D(), who: 'x', role: 'view' }];
  if (r < 0.82) return ['voice+', { doc: D(), hash: 'h' + int(3), secs: 3, mime: 'audio/webm' }];
  if (r < 0.83) return ['voice-t=', { doc: D(), hash: 'h' + int(3), words: [['a', 0.1, 0.5]], model: 'm', text: 'a', lang: 'en', ...(R() < 0.5 ? { edited: true } : {}), ...(R() < 0.5 ? { waveform: true } : {}) }];
  if (r < 0.84) return ['shs=', { doc: D(), tabs: [{ id: 's' + int(2), name: 'S' }], resources: [1] }];
  if (r < 0.85) return ['shc=', { doc: D(), cells: [['s0', int(3), int(3), 'v']] }];
  if (r < 0.86) return ['form+', { id: 'fm' + int(3), tb: T(), json: '{}' }];
  if (r < 0.87) return ['form=', { id: 'fm' + int(3), json: '{"x":1}' }];
  if (r < 0.88) return ['file+', { ws: 'w1', hash: 'h' + int(9), name: 'f', size: 1 }];
  if (r < 0.89) return ['media+', { id: 'v' + int(3), title: 'V' }];
  if (r < 0.90) return ['project+', { id: 'p' + int(2), name: 'P' }];
  if (r < 0.91) return [pick(['space=', 'filen=', 'gscript=']), { name: 'N', json: '{}' }];
  if (r < 0.92) return ['ice=', { urls: ['stun:x'], username: 'u', credential: 'c' }];
  if (r < 0.93) return ['read', { hash: 'h' + int(3), textHash: 'x' }];
  if (r < 0.94) return ['map', { src: 's' + int(2), col: 'c' + int(2) }];
  if (r < 0.95) return ['chat+', { id: 'ch' + int(2) }];
  if (L.length > 10) { const target = L[int(L.length)]; if (target.op !== 'retract') return [R() < 0.8 ? 'retract' : 'tomb+', { of: target.id }]; }   // withdrawals and deletions for good, of anything earlier
  return null;
}
