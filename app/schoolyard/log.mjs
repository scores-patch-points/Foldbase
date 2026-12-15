// log.mjs: Prentice's one door to the shared pharos log, on the newer pharos (the owner's choice, 2026-12-14).
import os from 'node:os';

const P = await import(process.env.PHAROS_LIB || `${os.homedir()}/Documents/claude code/pharos/lib/pharos.mjs`);
export const open = P.open;
export const weave = P.weave;
export const weaveMany = P.weaveMany ?? ((h, inputs) => inputs.map((x) => P.weave(h, x)));
export const hasKind = P.hasKind ?? ((h, name) => P.entries(h).some((e) => e.kind === 'kind' && e.body?.name === name));
export const recent = P.recent ?? ((h, { kinds, limit = Infinity } = {}) => { const all = P.entries(h).filter((e) => !kinds || kinds.includes(e.kind)); return limit === Infinity ? all : all.slice(-limit); });
export const current = P.current ?? ((h, { kind, addr = null }) => [...new Map(P.fold(h, addr ? { kind, addr } : { kind }).entries.map((e) => [e.addr, e])).values()]);
