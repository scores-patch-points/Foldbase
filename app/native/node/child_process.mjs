const no = (name) => () => { throw new Error(`${name}: a browser starts no processes`); };
export const spawn = no('spawn'), spawnSync = no('spawnSync'), execSync = no('execSync'), execFileSync = no('execFileSync'), execFile = no('execFile'), exec = no('exec'), fork = no('fork');
export default { spawn, spawnSync, execSync, execFileSync, execFile, exec, fork };
