export function createInterface({ input }) {
  const q = [], w = []; let buf = '', over = false;
  const put = (l) => (w.length ? w.shift()({ value: l, done: false }) : q.push(l));
  input.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) put(buf.slice(0, i)); });
  input.on('end', () => { if (buf) put(buf); over = true; while (w.length) w.shift()({ done: true }); });
  return { [Symbol.asyncIterator]() { return { next: () => (q.length ? Promise.resolve({ value: q.shift(), done: false }) : over ? Promise.resolve({ done: true }) : new Promise((r) => w.push(r))) }; }, close() {}, on() { return this; } };
}
export default { createInterface };
