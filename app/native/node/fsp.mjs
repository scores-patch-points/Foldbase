import fs from './rfs.mjs';
export const { readFile, writeFile, appendFile, readdir, stat, mkdir, rename, unlink, rm, access } = fs.promises;
export const open = () => { throw new Error('fs/promises open: not here'); }, lstat = stat, realpath = async (p) => p, copyFile = async (a, b) => fs.copyFileSync(a, b);
export default { readFile, writeFile, appendFile, readdir, stat, mkdir, rename, unlink, rm, access, open, lstat, realpath, copyFile };
