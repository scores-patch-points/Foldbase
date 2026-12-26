// pace-link.mjs: a slow link for tests, run by Reticulum's PipeInterface. Bytes from stdin go to a loopback TCP peer and back, each way held to
// a bit rate, as a LoRa radio's airtime would hold them. Counts what it carried into <count file> on exit. No radio.
//   node pace-link.mjs listen <port> <bits per second> [count file]   |   node pace-link.mjs connect <port> <bits per second> [count file]
import net from 'node:net';
import fs from 'node:fs';

const [mode, port, bps, countFile] = process.argv.slice(2);
const rate = Number(bps) / 8;   // bytes per second
const counts = { out: 0, in: 0 };
const save = () => { if (countFile) try { fs.writeFileSync(countFile, JSON.stringify(counts)); } catch { /* gone */ } };
/** a queue that lets out bytes no faster than `rate` */
function paced(write, key) {
  const q = []; let busy = false;
  const next = () => {
    if (!q.length) { busy = false; return; }
    busy = true; const b = q.shift(); counts[key] += b.length; save();
    setTimeout(() => { write(b); next(); }, (b.length / rate) * 1000);
  };
  return (b) => { for (let i = 0; i < b.length; i += 64) q.push(b.subarray(i, i + 64)); if (!busy) next(); };
}
const join = (sock) => {
  const toPeer = paced((b) => sock.write(b), 'out'), toUs = paced((b) => process.stdout.write(b), 'in');
  process.stdin.on('data', toPeer); sock.on('data', toUs);
  sock.on('close', () => process.exit(0)); process.stdin.on('end', () => process.exit(0));
};
if (mode === 'listen') { const s = net.createServer((sock) => { s.close(); join(sock); }); s.listen(Number(port), '127.0.0.1'); }
else { const sock = net.connect(Number(port), '127.0.0.1'); sock.on('connect', () => join(sock)); sock.on('error', () => process.exit(1)); }
