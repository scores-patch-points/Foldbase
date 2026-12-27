// ways.mjs: several ways to the same end, best first. The first that works on this device is used; why the others did not is kept, never swallowed.
// An error marked `final` (a wrong passphrase, a drive in use) is not a reason to try another way.
export async function firstWay(ways) {
  const tried = [];
  for (const { name, go } of ways) {
    try { return { way: name, value: await go(), tried }; } catch (e) { if (e.final) throw e; tried.push({ way: name, why: e.message }); }
  }
  throw Object.assign(new Error(tried.map((t) => `${t.way}: ${t.why}`).join('; ')), { tried });
}
