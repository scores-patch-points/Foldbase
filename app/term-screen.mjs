// term-screen.mjs: a small terminal screen for the page — enough of a VT to show a shell and a full-screen program (OpenCode's TUI
// among them) without a vendored emulator. Pure and browser-safe: bytes in (a string), cells and HTML out, no DOM touched here.
//
// Supports printable text, wrapping, line feed / carriage return / backspace / tab, cursor movement and absolute positioning,
// erase (display and line), insert/delete lines and characters, scroll regions, the alternate screen (?1049/?1047/?47), cursor
// visibility (?25), and SGR colour/style (16, 256 and 24-bit). Unknown sequences are skipped, never printed as garbage.
//
//   const s = new Screen(80, 24); s.write('\x1b[2J\x1b[Hhello'); s.toHtml()
const PALETTE = [
  '#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5',
  '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff',
];
const color256 = (n) => {
  n = Math.max(0, Math.min(255, n | 0));
  if (n < 16) return PALETTE[n];
  if (n < 232) {
    const i = n - 16, r = Math.floor(i / 36), g = Math.floor((i % 36) / 6), b = i % 6;
    const v = (x) => (x ? 55 + x * 40 : 0);
    return `#${[v(r), v(g), v(b)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
  }
  const v = 8 + (n - 232) * 10;
  return `#${[v, v, v].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
};
const blankCell = () => ({ ch: ' ', fg: null, bg: null, bold: false, dim: false, italic: false, underline: false, inverse: false });
const freshAttrs = () => ({ fg: null, bg: null, bold: false, dim: false, italic: false, underline: false, inverse: false });
const freshBuf = (cols, rows) => ({ lines: Array.from({ length: rows }, () => Array.from({ length: cols }, blankCell)), x: 0, y: 0, saved: { x: 0, y: 0 }, top: 0, bottom: rows - 1 });

export class Screen {
  constructor(cols = 80, rows = 24) {
    this.cols = Math.max(2, cols | 0); this.rows = Math.max(1, rows | 0);
    this.main = freshBuf(this.cols, this.rows);
    this.alt = null;
    this.buf = this.main;
    this.attrs = freshAttrs();
    this.cursorVisible = true;
    this.bracketedPaste = false;
    this.onAlt = false;
    this.pending = '';   // an escape sequence split across two reads
  }

  reset() {
    this.main = freshBuf(this.cols, this.rows); this.alt = null; this.buf = this.main; this.attrs = freshAttrs();
    this.cursorVisible = true; this.bracketedPaste = false; this.onAlt = false; this.pending = '';
  }

  resize(cols, rows) {
    cols = Math.max(2, cols | 0); rows = Math.max(1, rows | 0);
    if (cols === this.cols && rows === this.rows) return;
    const grow = (b) => {
      const lines = b.lines.slice(0, rows).map((l) => { const n = l.slice(0, cols); while (n.length < cols) n.push(blankCell()); return n; });
      while (lines.length < rows) lines.push(Array.from({ length: cols }, blankCell));
      b.lines = lines; b.x = Math.min(b.x, cols - 1); b.y = Math.min(b.y, rows - 1); b.bottom = rows - 1; b.top = Math.min(b.top, b.bottom);
    };
    this.cols = cols; this.rows = rows; grow(this.main); if (this.alt) grow(this.alt);
  }

  blank() { return blankCell(); }

  scrollUp(n = 1, top = this.buf.top, bottom = this.buf.bottom) {
    const b = this.buf;
    for (let k = 0; k < n; k++) {
      b.lines.splice(top, 1);
      b.lines.splice(bottom, 0, Array.from({ length: this.cols }, blankCell));
    }
  }
  scrollDown(n = 1, top = this.buf.top, bottom = this.buf.bottom) {
    const b = this.buf;
    for (let k = 0; k < n; k++) {
      b.lines.splice(bottom, 1);
      b.lines.splice(top, 0, Array.from({ length: this.cols }, blankCell));
    }
  }

  lineFeed() {
    const b = this.buf;
    if (b.y === b.bottom) this.scrollUp(1, b.top, b.bottom);
    else if (b.y < this.rows - 1) b.y++;
  }

  put(ch) {
    const b = this.buf;
    if (b.x >= this.cols) { b.x = 0; this.lineFeed(); }
    if (b.y >= this.rows) { b.y = this.rows - 1; this.scrollUp(1, b.top, b.bottom); }
    const cell = { ...blankCell(), ...this.attrs, ch };
    b.lines[b.y][b.x] = cell;
    b.x++;
  }

  sgr(params) {
    const a = this.attrs;
    const ps = params.length ? params : [0];
    // flatten ':' groups into one number list, with a marker for the 38/48 form (38:2::r:g:b is written as 38,2,r,g,b after this)
    const nums = [];
    for (const p of ps) {
      const parts = String(p).split(':').map((x) => (x === '' ? 0 : Number(x)));
      for (const n of parts) nums.push(Number.isFinite(n) ? n : 0);
    }
    for (let i = 0; i < nums.length; i++) {
      const n = nums[i];
      if (n === 0) Object.assign(a, freshAttrs());
      else if (n === 1) a.bold = true;
      else if (n === 2) a.dim = true;
      else if (n === 3) a.italic = true;
      else if (n === 4) a.underline = true;
      else if (n === 7) a.inverse = true;
      else if (n === 22) { a.bold = false; a.dim = false; }
      else if (n === 23) a.italic = false;
      else if (n === 24) a.underline = false;
      else if (n === 27) a.inverse = false;
      else if (n >= 30 && n <= 37) a.fg = PALETTE[n - 30];
      else if (n === 38 || n === 48) {
        const isFg = n === 38;
        const mode = nums[i + 1];
        if (mode === 5) { const c = color256(nums[i + 2]); if (isFg) a.fg = c; else a.bg = c; i += 2; }
        else if (mode === 2) {
          const r = Math.max(0, Math.min(255, nums[i + 2] | 0)), g = Math.max(0, Math.min(255, nums[i + 3] | 0)), b = Math.max(0, Math.min(255, nums[i + 4] | 0));
          const c = `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
          if (isFg) a.fg = c; else a.bg = c; i += 4;
        }
      }
      else if (n === 39) a.fg = null;
      else if (n >= 40 && n <= 47) a.bg = PALETTE[n - 40];
      else if (n === 49) a.bg = null;
      else if (n >= 90 && n <= 97) a.fg = PALETTE[n - 90 + 8];
      else if (n >= 100 && n <= 107) a.bg = PALETTE[n - 100 + 8];
    }
  }

  csi(prefix, params, inter, final) {
    const b = this.buf;
    const n = (i, d = 0) => { const v = params[i] === undefined || params[i] === '' ? d : Number(params[i]); return Number.isFinite(v) ? v : d; };
    const priv = prefix === '?';
    if (final === 'm' && !priv) return this.sgr(params);
    if (priv && (final === 'h' || final === 'l')) {
      const on = final === 'h';
      for (const p of params) {
        const mode = Number(p);
        if (mode === 25) this.cursorVisible = on;
        else if (mode === 2004) this.bracketedPaste = on;
        else if (mode === 47 || mode === 1047 || mode === 1049) this.setAlt(on, mode === 1049);
      }
      return;
    }
    if (priv) return;
    if (final === 'H' || final === 'f') { b.y = Math.max(0, Math.min(this.rows - 1, n(0, 1) - 1)); b.x = Math.max(0, Math.min(this.cols - 1, n(1, 1) - 1)); return; }
    if (final === 'A') { b.y = Math.max(b.top, b.y - n(0, 1)); return; }
    if (final === 'B') { b.y = Math.min(b.bottom, b.y + n(0, 1)); return; }
    if (final === 'C') { b.x = Math.min(this.cols - 1, b.x + n(0, 1)); return; }
    if (final === 'D') { b.x = Math.max(0, b.x - n(0, 1)); return; }
    if (final === 'E') { b.y = Math.min(b.bottom, b.y + n(0, 1)); b.x = 0; return; }
    if (final === 'F') { b.y = Math.max(b.top, b.y - n(0, 1)); b.x = 0; return; }
    if (final === 'G' || final === '`') { b.x = Math.max(0, Math.min(this.cols - 1, n(0, 1) - 1)); return; }
    if (final === 'd') { b.y = Math.max(0, Math.min(this.rows - 1, n(0, 1) - 1)); return; }
    if (final === 'J') {
      const m = n(0, 0);
      if (m === 0) { for (let x = b.x; x < this.cols; x++) b.lines[b.y][x] = blankCell(); for (let y = b.y + 1; y < this.rows; y++) b.lines[y] = Array.from({ length: this.cols }, blankCell); }
      else if (m === 1) { for (let y = 0; y < b.y; y++) b.lines[y] = Array.from({ length: this.cols }, blankCell); for (let x = 0; x <= b.x && x < this.cols; x++) b.lines[b.y][x] = blankCell(); }
      else { for (let y = 0; y < this.rows; y++) b.lines[y] = Array.from({ length: this.cols }, blankCell); }
      return;
    }
    if (final === 'K') {
      const m = n(0, 0);
      if (m === 0) for (let x = b.x; x < this.cols; x++) b.lines[b.y][x] = blankCell();
      else if (m === 1) for (let x = 0; x <= b.x && x < this.cols; x++) b.lines[b.y][x] = blankCell();
      else b.lines[b.y] = Array.from({ length: this.cols }, blankCell);
      return;
    }
    if (final === 'X') { const k = Math.max(1, n(0, 1)); for (let x = b.x; x < Math.min(this.cols, b.x + k); x++) b.lines[b.y][x] = blankCell(); return; }
    if (final === 'L') { if (b.y >= b.top && b.y <= b.bottom) this.scrollDown(n(0, 1), b.y, b.bottom); return; }
    if (final === 'M') { if (b.y >= b.top && b.y <= b.bottom) this.scrollUp(n(0, 1), b.y, b.bottom); return; }
    if (final === 'S') { this.scrollUp(n(0, 1), b.top, b.bottom); return; }
    if (final === 'T') { this.scrollDown(n(0, 1), b.top, b.bottom); return; }
    if (final === 'P') { const k = Math.max(1, n(0, 1)); b.lines[b.y].splice(b.x, k); while (b.lines[b.y].length < this.cols) b.lines[b.y].push(blankCell()); return; }
    if (final === '@') { const k = Math.max(1, n(0, 1)); for (let j = 0; j < k; j++) b.lines[b.y].splice(b.x, 0, blankCell()); b.lines[b.y].length = this.cols; return; }
    if (final === 'r') { b.top = Math.max(0, Math.min(this.rows - 1, n(0, 1) - 1)); b.bottom = Math.max(b.top, Math.min(this.rows - 1, n(1, this.rows) - 1)); b.x = 0; b.y = 0; return; }
    if (final === 'h' || final === 'l') return;   // non-private modes (insert, etc.): ignored
    if (final === 's') { b.saved = { x: b.x, y: b.y }; return; }
    if (final === 'u') { b.x = b.saved.x; b.y = b.saved.y; return; }
  }

  setAlt(on, saveCursor) {
    const b = this.buf;
    if (on && !this.onAlt) {
      if (saveCursor) b.saved = { x: b.x, y: b.y };
      this.alt = freshBuf(this.cols, this.rows);
      this.buf = this.alt; this.onAlt = true;
    } else if (!on && this.onAlt) {
      const saved = this.alt.saved;
      this.alt = null; this.buf = this.main; this.onAlt = false;
      if (saveCursor && saved) { this.buf.x = saved.x; this.buf.y = saved.y; }
    }
  }

  write(text) {
    const s = this.pending + String(text == null ? '' : text);
    this.pending = '';
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === '\x1b') {
        const nxt = s[i + 1];
        if (nxt === undefined) { this.pending = s.slice(i); return; }
        if (nxt === '[') {
          // CSI: parameter bytes 0x30-0x3F (including '?' private prefix), intermediate 0x20-0x2F, final 0x40-0x7E
          let j = i + 2, prefix = '';
          if (s[j] === '?' || s[j] === '>' || s[j] === '=' || s[j] === '<') { prefix = s[j]; j++; }
          let p = '';
          while (j < s.length && s[j] >= '0' && s[j] <= '9' || s[j] === ';' || s[j] === ':') { p += s[j]; j++; }
          let inter = '';
          while (j < s.length && s[j] >= ' ' && s[j] <= '/') { inter += s[j]; j++; }
          if (j >= s.length) { this.pending = s.slice(i); return; }
          const final = s[j];
          if (final < '@' || final > '~') { i = j + 1; continue; }
          this.csi(prefix, p === '' ? [] : p.split(';'), inter, final);
          i = j + 1; continue;
        }
        if (nxt === ']') {
          // OSC: ends with BEL or ST (ESC \)
          let j = i + 2;
          while (j < s.length && s[j] !== '\x07' && !(s[j] === '\x1b' && s[j + 1] === '\\')) j++;
          if (j >= s.length) { this.pending = s.slice(i); return; }
          i = s[j] === '\x07' ? j + 1 : j + 2; continue;
        }
        if (nxt === '(' || nxt === ')' || nxt === '*' || nxt === '+') {
          if (i + 2 >= s.length) { this.pending = s.slice(i); return; }
          i += 3; continue;
        }
        if (nxt === 'M') { const b = this.buf; if (b.y === b.top) this.scrollDown(1, b.top, b.bottom); else if (b.y > 0) b.y--; i += 2; continue; }
        if (nxt === 'D') { this.lineFeed(); i += 2; continue; }
        if (nxt === 'E') { this.buf.x = 0; this.lineFeed(); i += 2; continue; }
        if (nxt === '7') { this.buf.saved = { x: this.buf.x, y: this.buf.y }; i += 2; continue; }
        if (nxt === '8') { this.buf.x = this.buf.saved.x; this.buf.y = this.buf.saved.y; i += 2; continue; }
        if (nxt === 'c') { this.reset(); i += 2; continue; }
        i += 2; continue;
      }
      if (ch === '\r') { this.buf.x = 0; i++; continue; }
      if (ch === '\n') { this.lineFeed(); i++; continue; }
      if (ch === '\b') { this.buf.x = Math.max(0, this.buf.x - 1); i++; continue; }
      if (ch === '\t') { const nx = Math.min(this.cols - 1, (Math.floor(this.buf.x / 8) + 1) * 8); this.buf.x = nx; i++; continue; }
      if (ch === '\x07' || ch === '\x00' || ch < ' ') { i++; continue; }
      // a surrogate pair is one character, not two cells
      const cp = s.codePointAt(i);
      const chs = String.fromCodePoint(cp);
      this.put(chs);
      i += chs.length;
    }
  }

  lines() { return this.buf.lines; }
  cursor() { return { x: this.buf.x, y: this.buf.y, visible: this.cursorVisible }; }

  /** plain text of the screen's rows, trailing blanks trimmed: for tests and copy */
  text() {
    return this.buf.lines.map((line) => line.map((c) => c.ch).join('').replace(/\s+$/, '')).join('\n');
  }

  /** the screen as HTML rows of styled spans, with the cursor marked; the caller puts it inside a monospace element */
  toHtml() {
    const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const b = this.buf, cur = { x: b.x, y: b.y, on: this.cursorVisible };
    const out = [];
    for (let y = 0; y < this.rows; y++) {
      let row = '', open = '', openKey = null;
      for (let x = 0; x < this.cols; x++) {
        const c = b.lines[y][x] || blankCell();
        const isCur = cur.on && y === cur.y && x === cur.x;
        let fg = c.fg, bg = c.bg;
        if (c.inverse) { const f = fg || '#e5e5e5', g = bg || '#111111'; fg = g; bg = f; }
        const style = (fg ? `color:${fg};` : '') + (bg ? `background:${bg};` : '') + (c.bold ? 'font-weight:700;' : '') + (c.dim ? 'opacity:.6;' : '') + (c.italic ? 'font-style:italic;' : '') + (c.underline ? 'text-decoration:underline;' : '') + (isCur ? 'outline:1px solid currentColor;' : '');
        const key = style + (isCur ? '|c' : '');
        const ch = c.ch === '' ? ' ' : c.ch;
        if (key !== openKey) { if (open) row += '</span>'; open = style || key ? `<span style="${style}">` : ''; openKey = key; row += open; }
        row += esc(ch);
      }
      if (open) row += '</span>';
      out.push(`<div class="tline">${row || '&nbsp;'}</div>`);
    }
    return out.join('');
  }
}

export default Screen;
