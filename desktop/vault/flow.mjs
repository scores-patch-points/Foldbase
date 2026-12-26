// flow.mjs: the steps the small vault window goes through. No Electron here, so it is tested as it runs. The window shows what `do` gives back: { screen, ... }.
//   new -> key -> (again) -> done        locked -> open
import { connect, unlock, setUp, finish } from './client.mjs';

export function createFlow(config, { changed = () => {}, acts: others = {}, ...opts } = {}) {
  let v = null, typed = null, turn = null, going = null;
  const door = async () => { if (!v || v.closed()) v = await connect(config, { ...opts, onEvent: (e) => changed('locked', e.why), onClose: () => changed('locked', 'closed') }); return v; };
  const look = async () => { const h = await (await door()).ask('hello'); return h.state === 'empty' || h.state === 'setup' ? { screen: 'new' } : h.here ? h.ready ? { screen: 'open', ...(others.more ? await others.more(h) : {}) } : { screen: 'finish', chip: h.chip } : { screen: 'locked', pass: h.pass || !h.chip }; };
  const without = async (e) => { if (e.code === 'cancelled') throw e; };   // said no to the touch: asked again, not skipped
  const settled = (chip) => { changed('open'); return { screen: 'done', chip }; };
  const { more, leave, ...rest } = others, acts = {
    ...rest, look,
    /** the passphrase was chosen: gives the recovery key, this once */
    async begin(passphrase) {
      const c = await door(), shown = new Promise((yes, no) => { turn = { yes, no }; });
      going = setUp(c, config, { passphrase, withoutChip: without, show: (key) => new Promise((yes) => { const t = turn; turn = null; typed = yes; if (t) t.yes(key); }) });
      going.catch((e) => { if (turn) turn.no(e); });
      return { screen: 'key', key: await shown };
    },
    /** what was typed back */
    async typed(text) {
      if (!typed) return look(); const answer = typed, again = new Promise((yes, no) => { turn = { yes, no }; }); typed = null; answer(String(text)); again.catch(() => {});
      return Promise.race([going.then((r) => settled(r.chip)), again.then(() => ({ screen: 'again' }))]);
    },
    async finish() { return settled((await finish(await door(), config, { withoutChip: without })).chip); },
    async skip() { await (await door()).ask('setup.finish'); return settled(false); },   // go on with the passphrase alone
    async unlock(passphrase) { await unlock(await door(), config, { passphrase: async () => String(passphrase || '') }); const r = await look(); if (r.screen === 'open') changed('open'); return r; },
    async recover({ key, passphrase }) { await (await door()).ask('recover', { recoveryKey: String(key), passphrase: String(passphrase) }); return { screen: 'finish' }; },
    async lock() { if (v && !v.closed()) { if (leave) await leave(); if (v && !v.closed()) await v.ask('lock'); } return look(); },   // leave: what must go in before it locks
  };
  return {
    async do(what, value) { if (!Object.hasOwn(acts, what)) throw new Error('Not known.'); try { return await acts[what](value); } catch (e) { return { error: e.message || 'That did not work.', code: e.code || '' }; } },
    hello: async () => (await door()).ask('hello'),
    vault: () => (v && !v.closed() ? v : null), close: () => { if (v) v.close(); },
  };
}
