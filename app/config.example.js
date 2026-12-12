// Copy to config.js (which is not committed) and set the routes your spaces use. A route is "<kind>:<address>".
//   relay:<url>              a blind relay (app/relay.mjs)
//   mailbox:<url>#<token>    a mailbox server (app/mailbox/mailbox.mjs); the part after # is its token, sent only in a header
// Anyone who gets a share link also gets these routes (and the token), so use a token you are willing to share with everyone you invite.
// window.EODB_PIPE = 'wss://pipe.example.org/';   // a blind pipe (app/pipe/server.mjs), so cloud-setup.html can set up an inbox from a browser
//   gmail:<client id>        the person's own Gmail, as sealed messages in a hidden label (app/gmail.mjs); added from the app, not from here
//   outlook:<tenant>/<application id>   the person's own Microsoft 365 / Outlook mailbox through Graph (app/outlook.mjs); jmap:api.fastmail.com   their Fastmail (app/jmap.mjs). Both are added from the app.
// window.EODB_MS_APP = '11111111-2222-3333-4444-555555555555';   // your Microsoft application id (public, no secret): the first screen's "I kept this space in my email" uses it instead of asking
// window.EODB_GITHUB_CLIENT_ID = 'Iv1.0123456789abcdef';   // our GitHub OAuth app (personalised, not a default): Settings, Connections, Sign in with GitHub. Register the callback address the app shows you (its origin + /oauth-callback.html) as an authorization callback URL in the app's settings.
// window.EODB_GITHUB_CLIENT_SECRET = '...';   // the app's secret: the code exchange needs it. Keep it on devices you trust (your own machines, the hosted app), or omit it and connect with a personal access token instead.
window.EODB_ROUTES = ['mailbox:https://mail.example.org#PUT-THE-TOKEN-HERE'];
