// Copy to config.js (which is not committed) and set the routes your spaces use. A route is "<kind>:<address>".
//   relay:<url>              a blind relay (app/relay.mjs)
//   mailbox:<url>#<token>    a mailbox server (app/mailbox/mailbox.mjs); the part after # is its token, sent only in a header
// Anyone who gets a share link also gets these routes (and the token), so use a token you are willing to share with everyone you invite.
// window.EODB_PIPE = 'wss://pipe.example.org/';   // a blind pipe (app/pipe/server.mjs), so cloud-setup.html can set up an inbox from a browser
//   outlook:<tenant>/<application id>   the person's own Microsoft 365 / Outlook mailbox through Graph (app/outlook.mjs); jmap:api.fastmail.com   their Fastmail (app/jmap.mjs). Both are added from the app.
// window.EODB_MS_APP = '11111111-2222-3333-4444-555555555555';   // your Microsoft application id (public, no secret): the first screen's "I kept this space in my email" uses it instead of asking
// window.EODB_GOOGLE_CLIENT_ID = '123456789012-abc.apps.googleusercontent.com';   // your Google "Web application" client id (public, no secret), for Sign in with Gmail in Mail: see GMAIL.md
// window.EODB_GITHUB_CLIENT_ID = 'Iv23livftc7ZekSCjCvL';   // our GitHub App (foldbase.org): already baked in, set here only to use a different one. Register this copy's callback address (its origin + /oauth-callback.html) as a redirect URI in the app's settings.
// window.EODB_GITHUB_CLIENT_SECRET = '...';   // the app's secret: the code exchange needs it. Keep it on devices you trust (your own machines, the hosted app), or omit it and connect with a personal access token instead.
window.EODB_ROUTES = ['mailbox:https://mail.example.org#PUT-THE-TOKEN-HERE'];
