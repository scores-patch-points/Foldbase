// google-setup-help.mjs: what a person is told while making their OWN Google app ID, and what a failure means in plain words.
//
// Foldbase has no Google app of its own. To keep a copy in Google Drive a person makes a free app ID (an "OAuth client ID") in their own Google project, once. Google gives no way to do
// that for them (there is no API that makes a web client), so the smoothness is in the guidance: each step has its link and exactly what to do there, the one value Google must be
// told (this page's address) is ready to copy, and when a step was missed the failure says which one and gives its link again.
//
// Typed gap: the console page addresses and the words on them are Google's and change; they were read from Google's own help pages and Foldbase's earlier steps, not from the live console.
const CONSOLE = 'https://console.cloud.google.com';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
export const FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';   // only for sharing a sealed file: files this app makes itself

/** the steps, in order. `copy` is a value to put in Google as it is; `check` marks the step where the person pastes what they made. */
export function steps({ origin }) {
  return [
    { id: 'project', title: 'Make a project', link: `${CONSOLE}/projectcreate`, open: 'Open Google Cloud',
      do: 'Any name will do, such as Foldbase. It is free. Google may ask you to agree to its terms first.' },
    { id: 'api', title: 'Turn on the Drive API', link: `${CONSOLE}/apis/library/drive.googleapis.com`, open: 'Open the Drive API',
      do: 'Press Enable. Check that the project at the top is the one you just made.' },
    { id: 'screen', title: 'Set up the sign-in screen', link: `${CONSOLE}/auth/overview`, open: 'Open the sign-in screen',
      do: 'Press Get started. Give it a name (Foldbase) and your email, choose External, and agree.' },
    { id: 'scope', title: 'Allow the two narrow permissions', link: `${CONSOLE}/auth/scopes`, open: 'Open permissions',
      do: 'Press Add or remove scopes and tick the two ending in drive.appdata (its own hidden folder, for keeping a copy) and drive.file (files this app makes itself, for sharing). Never your other files. Press Update, then Save.', copy: DRIVE_SCOPE },
    { id: 'tester', title: 'Add yourself as a test user', link: `${CONSOLE}/auth/audience`, open: 'Open audience',
      do: 'Under Test users press Add users and type the Google address you will use. While the app is in Testing, Google asks you to sign in again about once a week; Publish app on the same page is how to stop that.' },
    { id: 'client', title: 'Make the app ID', link: `${CONSOLE}/auth/clients/create`, open: 'Open clients',
      do: 'Type: Web application. Under Authorized JavaScript origins press Add URI and paste the address below. Press Create, then copy the Client ID.', copy: origin },
  ];
}

const STEP = Object.fromEntries(steps({ origin: '' }).map((s) => [s.id, s]));
const at = (id) => ({ step: id, link: STEP[id].link, linkText: STEP[id].open });

/** a Google error body (JSON from the Drive API or the sign-in), as { reason, message } */
export function readGoogleError(body) {
  let j = null; try { j = typeof body === 'string' ? JSON.parse(body) : body; } catch (e) { j = null; }
  const e = j && j.error;
  if (typeof e === 'string') return { reason: e, message: String(j.error_description || '') };
  return { reason: String((e && e.errors && e.errors[0] && e.errors[0].reason) || (e && e.status) || ''), message: String((e && e.message) || '') };
}

/** what went wrong, in words a person can act on, and which step to go back to. `stage` is 'sign-in' (the Google window) or 'drive' (the first call to Drive). */
export function explain({ stage, error, status, body, origin }) {
  const msg = String((error && error.message) || error || '');
  if (stage === 'drive') {
    const g = readGoogleError(body), text = `${g.reason} ${g.message}`.toLowerCase();
    if (status === 403 && (text.includes('accessnotconfigured') || text.includes('service_disabled') || text.includes('has not been used') || text.includes('is disabled')))
      return { say: 'The Drive API is switched off for this project. Press Enable on its page, wait a minute, and check again.', ...at('api') };
    if (status === 403 || text.includes('insufficient') || text.includes('scope'))
      return { say: 'Google signed you in, but the drive.appdata permission was not added to the sign-in screen, so Drive refused. Add it, then check again.', ...at('scope') };
    if (status === 401) return { say: 'Google did not accept the sign-in. Check again and allow it when Google asks.' };
    return { say: `Drive answered with an error (${status || 'no answer'}${g.message ? ': ' + g.message : ''}). Check again in a minute.` };
  }
  const low = msg.toLowerCase(), code = String((error && error.code) || '');
  // Google's own script could not be fetched: a script blocker, no network, or a browser or network that hides the connection (Tor Browser is turned away by Google often). Nothing here can tell which, so it says what can be done.
  if (code === 'no_script') return { say: 'This browser could not load Google\'s sign-in. Browsers and networks that hide your connection, such as Tor Browser, are often turned away by Google, and so are pages with scripts blocked. You can keep a copy on a relay or on another device instead.' };
  if (code === 'access_denied' || low.includes('access_denied') || low.includes('access denied')) return { say: 'Google would not let this address in. Add it under Test users (or press Publish app), and make sure you pressed Allow.', ...at('tester') };
  if (code === 'invalid_client' || code === 'unauthorized_client' || low.includes('invalid_client') || low.includes('unauthorized_client') || low.includes('not found')) return { say: 'Google does not know that app ID. Copy it again from the Clients page: it ends in .apps.googleusercontent.com.', ...at('client') };
  if (low.includes('window was closed') || low.includes('popup_closed'))
    return { say: `The Google window closed before it finished. If it showed an error about the address (origin_mismatch), add exactly ${origin || 'this page\'s address'} under Authorized JavaScript origins, wait a minute, and try again. If you just closed it, try again and press Allow.`, ...at('client') };
  if (low.includes('blocked') || low.includes('pop-up') || low.includes('popup')) return { say: 'The browser blocked the Google window. Allow pop-ups for this page and try again.' };
  return { say: msg ? `Google did not sign in: ${msg}` : 'Google did not sign in. Try again.' };
}
