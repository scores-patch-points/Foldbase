export const fileURLToPath = (u) => decodeURIComponent(new URL(u, location.origin).pathname);
export const pathToFileURL = (p) => new URL(p.split('/').map(encodeURIComponent).join('/'), location.origin);
export default { fileURLToPath, pathToFileURL, URL };
