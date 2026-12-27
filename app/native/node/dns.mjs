export const lookup = async () => { throw new Error('dns: not in a browser'); }, resolve = lookup; export default { lookup, resolve };
