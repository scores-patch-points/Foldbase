// env.mjs: where the other repos live comes from the environment and has no default: a repo stands on its own.
// Absent, it is a typed gap that says what to set, never a guess at a path on one person's machine.
export function home(name, what) {
  const v = process.env[name];
  if (!v) throw new Error(`typed gap: ${name} is not set (${what})`);
  return v;
}
