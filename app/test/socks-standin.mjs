// A stand-in for Tor's SOCKS port, for tests: SOCKS5 CONNECT with no sign-in. It records what it was asked for, and connects a NAME it has been
// told about to a server on this machine, as Tor would connect it to the real one. A name it does not know cannot be reached.
import net from 'node:net';

export async function socksStandin({ port = 0, glue = false } = {}) {
  const names = new Map(), asked = [], open = new Set(), auths = [];
  const server = net.createServer((client) => {
    open.add(client); client.on('close', () => open.delete(client)); client.on('error', () => {});
    let buf = Buffer.alloc(0), step = 'hello';
    const onData = (d) => {
      buf = Buffer.concat([buf, d]);
      if (step === 'hello') {
        if (buf.length < 2 || buf.length < 2 + buf[1]) return;
        const methods = [...buf.subarray(2, 2 + buf[1])];
        buf = buf.subarray(2 + buf[1]);
        if (methods.includes(2)) { step = 'auth'; client.write(Buffer.from([5, 2])); return; }
        step = 'request'; client.write(Buffer.from([5, 0]));
      }
      if (step === 'auth') {
        if (buf.length < 2) return;
        const ulen = buf[1]; if (buf.length < 2 + ulen + 1) return;
        const plen = buf[2 + ulen]; if (buf.length < 2 + ulen + 1 + plen) return;
        const user = buf.toString('utf8', 2, 2 + ulen), pass = buf.toString('utf8', 3 + ulen, 3 + ulen + plen);
        auths.push({ user, pass });
        buf = buf.subarray(3 + ulen + plen); step = 'request'; client.write(Buffer.from([1, 0]));
        if (!buf.length) return;
      }
      if (step !== 'request' || buf.length < 5) return;
      const atyp = buf[3], at = atyp === 3 ? 5 : 4, size = atyp === 3 ? buf[4] : atyp === 1 ? 4 : 16;
      if (buf.length < at + size + 2) return;
      const host = atyp === 3 ? buf.toString('utf8', at, at + size) : [...buf.subarray(at, at + size)].join('.');
      const wanted = { atyp, host, port: buf.readUInt16BE(at + size) }; asked.push(wanted);
      const early = buf.subarray(at + size + 2); step = 'through'; client.removeListener('data', onData);
      const answer = (code) => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]);
      const to = names.get(host);
      if (!to) return client.end(answer(4));
      const far = net.connect(to, '127.0.0.1');
      open.add(far); far.on('close', () => { open.delete(far); client.destroy(); }); client.on('close', () => far.destroy());
      far.on('error', () => { if (!client.destroyed) client.end(answer(5)); });
      far.once('connect', () => {
        const join = (first) => { client.write(first ? Buffer.concat([answer(0), first]) : answer(0)); if (early.length) far.write(early); client.pipe(far); far.pipe(client); };
        // `glue`: the far end's first words arrive in the same packet as the answer, as a mail server's greeting may
        if (glue === true || (glue && glue(wanted))) far.once('data', (d) => { far.pause(); join(d); far.resume(); }); else join();
      });
    };
    client.on('data', onData);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return {
    port: server.address().port, names, asked, auths,
    close: () => new Promise((resolve) => { for (const s of open) s.destroy(); server.close(() => resolve()); }),
  };
}
