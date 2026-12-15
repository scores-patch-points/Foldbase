// account-places.mjs: what one signed-in account reaches, as places that can be searched and written ({ name, carrier }). A space kept in any of them is found by one search
// (recovery.mjs findHeld / openHeld) and opened only by its password. Signing in is the page's (it has the person to ask); this file only says which places a sign-in opens.
// Nothing here keeps a sign-in: a token, key or password lives in the carrier's closure until the page lets it go.
import { outlookCarrier, oneDriveCarrier } from './outlook.mjs';
import { jmapCarrier } from './jmap.mjs';
import { matrixCarrier } from './matrix-shelf.mjs';
import { filenCarrier } from './filen.mjs';
import { openStorage } from './inbox-storage.mjs';

/** a Microsoft account (signed in with SCOPE_ALL): the mail folder, and the app's own folder in OneDrive */
export const microsoftPlaces = (appId, { mail = {}, drive = {} } = {}) => [{ name: 'Microsoft mail', carrier: outlookCarrier(appId, mail) }, { name: 'OneDrive', carrier: oneDriveCarrier(appId, drive) }];
export const fastmailPlaces = (opts) => [{ name: 'Fastmail', carrier: jmapCarrier('api.fastmail.com', opts) }];
export const matrixPlaces = (session) => [{ name: 'your Matrix server', carrier: matrixCarrier({ hs: session.hs, token: async () => session.token, userId: session.userId }) }];
export const filenPlaces = (session, opts) => [{ name: 'Filen', carrier: filenCarrier(session, opts) }];
/** Dropbox or an S3 bucket, from the settings inbox-storage.mjs prepare() returns */
export function storagePlaces(config, fetcher, urls) {
  const s = openStorage(config, fetcher, urls);
  return [{ name: config.kind === 's3' ? `the bucket ${config.bucket}` : 'Dropbox', carrier: { list: () => s.list(), get: (n) => s.get(n), putNew: (n, b) => s.put(n, b) } }];
}
