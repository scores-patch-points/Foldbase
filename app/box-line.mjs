// box-line.mjs: many requests over the one sealed line between two of a person's own devices (home-line.mjs, FOR.apps), so an app that runs on one is used on another.
// A message is: which stream (4 bytes), what it is (1 byte), the rest. The one who asks opens streams; the other answers. Each way of a stream may send only what the other has made room for, so a big
// download neither fills memory nor starves the rest.
// Typed gaps, hand-set: WINDOW and PIECE are not measured; a line goes through our relay even when both devices are in one house.
export const WINDOW = 512 * 1024, PIECE = 32 * 1024;
const OPEN = 1, HEAD = 2, DATA = 3, END = 4, STOP = 5, MORE = 6;
const te = new TextEncoder(), td = new TextDecoder(), bytes = (x) => (typeof x === 'string' ? te.encode(x) : x instanceof Uint8Array ? x : new Uint8Array(x)), json = (b) => JSON.parse(td.decode(b));

/** send(u8): one message out. opened(head, stream): somebody asks (the answering end only). -> { take(u8), open(head, on), close(why), size } */
export function streams(send, opened = null) {
  const all = new Map(); let next = 1, over = '';
  const put = (id, kind, body = new Uint8Array(0)) => { if (over) return; const m = new Uint8Array(5 + body.length); new DataView(m.buffer).setUint32(0, id); m[4] = kind; m.set(body, 5); send(m); };
  function stream(id, on) {
    let room = WINDOW, wake = null, mine = false, theirs = false, dead = false, took = Promise.resolve();
    const gone = () => { if (mine && theirs) all.delete(id); }, wakeUp = () => { const w = wake; wake = null; w?.(); };
    const s = {
      on, get dead() { return dead; },
      head(o) { if (!dead) put(id, HEAD, te.encode(JSON.stringify(o))); },
      /** resolves once it is sent: wait for it before the next, so nothing piles up */
      async write(x) { const b = bytes(x); for (let at = 0; at < b.length;) { while (!room && !dead) await new Promise((r) => { wake = r; }); if (dead) throw new Error('closed'); const n = Math.min(PIECE, room, b.length - at); room -= n; put(id, DATA, b.subarray(at, at + n)); at += n; } },
      end() { if (dead || mine) return; mine = true; put(id, END); gone(); },
      stop(why = '') { if (dead) return; put(id, STOP, te.encode(String(why).slice(0, 300))); s.lost(why, true); },
      lost(why, quiet) { if (dead) return; dead = true; all.delete(id); wakeUp(); if (!quiet) on.stop?.(why || 'closed'); },
      take(kind, b) {
        if (kind === HEAD) on.head?.(json(b));
        else if (kind === DATA) { const n = b.length; took = took.then(() => (dead ? null : on.data?.(b))).then(() => { if (!dead) { const m = new Uint8Array(4); new DataView(m.buffer).setUint32(0, n); put(id, MORE, m); } }, (e) => s.stop(e?.message)); }
        else if (kind === END) { theirs = true; took = took.then(() => { if (!dead) { on.end?.(); gone(); } }); }
        else if (kind === STOP) s.lost(td.decode(b)); else if (kind === MORE) { room += new DataView(b.buffer, b.byteOffset, 4).getUint32(0); wakeUp(); }
      },
    };
    all.set(id, s); return s;
  }
  return {
    get size() { return all.size; },
    open(head, on) { if (over) throw new Error(over); const id = next++, s = stream(id, on); put(id, OPEN, te.encode(JSON.stringify(head))); return s; },
    take(m) {
      if (m.length < 5 || over) return; const id = new DataView(m.buffer, m.byteOffset).getUint32(0), kind = m[4], b = m.subarray(5), s = all.get(id);
      if (kind === OPEN) { if (!opened || s) return; const on = {}, n = stream(id, on); let h; try { h = json(b); } catch { return n.stop('not understood'); } Promise.resolve().then(() => opened(h, n)).catch((e) => n.stop(e?.message || 'failed')); return; }
      s?.take(kind, b);
    },
    close(why = 'The connection closed.') { if (over) return; over = why; for (const s of [...all.values()]) s.lost(why); },
  };
}

/** the asking end: lines to the person's own devices, opened when needed and again when one drops. hop(pub) -> a homeThrough class. */
export function farEnd(hop, { idleMs = 10 * 60_000 } = {}) {   // idleMs: typed gap, hand-set
  const lines = new Map();
  function to(pub) {
    const had = lines.get(pub); if (had) return had;
    const p = new Promise((ok, no) => {
      const ws = new (hop(pub))('wss://home.invalid/x'); let M = null, timer = null;
      const off = () => { if (lines.get(pub) === p) lines.delete(pub); clearInterval(timer); M?.close(); no(new Error('That device did not answer.')); };
      ws.onopen = () => { M = streams((m) => ws.send(m)); M.end = () => { ws.close(); off(); }; let quiet = Date.now(); timer = setInterval(() => { if (M.size) quiet = Date.now(); else if (Date.now() - quiet > idleMs) M.end(); }, 30_000); timer.unref?.(); ok(M); };
      ws.onmessage = (e) => M?.take(new Uint8Array(e.data)); ws.onerror = ws.onclose = off;
    });
    p.catch(() => {}); lines.set(pub, p); return p;
  }
  /** one stream; where the line was lost before an answer and asking twice does no harm, it is asked once more */
  async function open(pub, head, on, again = true) {
    let answered = false; const M = await to(pub);
    try { return M.open(head, { ...on, head: (h) => { answered = true; on.head?.(h); }, stop: (why) => on.stop?.(why, answered) }); } catch (e) { if (!again) throw e; lines.delete(pub); return open(pub, head, on, false); }
  }
  return {
    open,
    /** a question and its short answer */
    ask: (pub, q, ms = 20_000) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('That device did not answer.')), ms), done = (f, x) => { clearTimeout(t); f(x); }; open(pub, q, { head: (h) => (h.error ? done(no, new Error(h.error)) : done(ok, h)), stop: (why) => done(no, new Error(why || 'That device did not answer.')) }).then((s) => s.end(), (e) => done(no, e)); }),
    close() { for (const p of [...lines.values()]) p.then((M) => M.end(), () => {}); lines.clear(); },
  };
}
