// once.mjs: one device does a job, the others leave it alone. Browser and Node.
// A claim is a name that can be written only once, on a place every device reaches (a carrier's putNew). The names are hashes under
// the space's key and the bytes are sealed, so the place learns neither the job nor the device.
//
//   const c = await claimOnce({ store, key, id, slot, holder, leaseMs })
//   if (c.ok) { ...the job...; await c.done(); }
//
// A claim lasts leaseMs; after that, with no `done`, another device takes the next turn. A job must end inside its lease.
// LIMITS: leases are judged by each device's own clock (a typed gap: clocks far apart can run a job twice), and two devices
// that cannot reach the same place can both claim.

const TURNS = 3;   // typed gap: how many devices in a row may try one slot before it is left
const te = new TextEncoder(), td = new TextDecoder();
const taken = (e) => !!e && (e.status === 409 || e.code === 'EXISTS');

async function tools(key) {
  const sub = globalThis.crypto.subtle, raw = te.encode(`eodb-once/1|${key}`);
  const mac = await sub.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const aes = await sub.importKey('raw', await sub.digest('SHA-256', raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    name: async (what) => 'c1/' + [...new Uint8Array(await sub.sign('HMAC', mac, te.encode(what)))].map((b) => b.toString(16).padStart(2, '0')).join(''),
    async seal(name, value) {
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await sub.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(name) }, aes, te.encode(JSON.stringify(value))));
      const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
    },
    async open(name, bytes) {
      try { return JSON.parse(td.decode(await sub.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: te.encode(name) }, aes, bytes.slice(12)))); } catch { return null; }
    },
  };
}

export async function claimOnce({ store, key, id, slot, holder, leaseMs, now = Date.now }) {
  if (!(leaseMs > 0)) throw new Error('a claim needs leaseMs');
  const t = await tools(key), job = `${id}|${slot}`;
  const doneName = await t.name(`${job}|done`);
  if (await store.get(doneName)) return { ok: false, why: 'done' };
  for (let turn = 0; turn < TURNS; turn++) {
    const name = await t.name(`${job}|${turn}`);
    let held = await store.get(name);
    if (!held) {
      // the seal's random iv makes every claim's bytes its own, so a place that accepts "the same bytes again" cannot give two winners
      try {
        await store.putNew(name, await t.seal(name, { holder, until: now() + leaseMs }));
        return {
          ok: true, turn,
          async done() { try { await store.putNew(doneName, await t.seal(doneName, { holder, at: now() })); } catch (e) { if (!taken(e)) throw e; } },
        };
      } catch (e) { if (!taken(e)) throw e; held = await store.get(name); }
    }
    const c = held && await t.open(name, held);
    if (!c || c.until > now()) return { ok: false, why: 'held', holder: c ? c.holder : null };   // unreadable is someone's: never taken over
  }
  return { ok: false, why: 'gave up' };
}

/** which turn of a trigger this is: the same on every device */
export function slotOf(trigger, now) {
  const t = trigger || {};
  if (t.type === 'poll') return `p${Math.floor(now / t.intervalMs)}`;
  if (t.type === 'daily') return `d${new Date(now).toISOString().slice(0, 10)}`;
  return `m${Math.floor(now / 60_000)}`;
}
