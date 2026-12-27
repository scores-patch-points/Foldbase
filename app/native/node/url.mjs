export const fileURLToPath = (u) => decodeURIComponent(new URL(u).pathname);
export const pathToFileURL = (p) => new URL('file://' + p.split('/').map(encodeURIComponent).join('/'));
export default { fileURLToPath, pathToFileURL, URL };
