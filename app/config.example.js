// Copy to config.js (which is not committed) and set the routes your spaces use. A route is "<kind>:<address>".
//   relay:<url>              a blind relay (app/relay.mjs)
//   mailbox:<url>#<token>    a mailbox server (app/mailbox/mailbox.mjs); the part after # is its token, sent only in a header
// Anyone who gets a share link also gets these routes (and the token), so use a token you are willing to share with everyone you invite.
// window.EODB_PIPE = 'wss://pipe.example.org/';   // a blind pipe (app/pipe/server.mjs), so cloud-setup.html can set up an inbox from a browser
// window.EODB_PIPE_SECOND = 'wss://second.example.org/pipe/';   // a second pipe run by somebody else, for web sites (deploy/pipe/README.md, "Two relays"); it must be in relays.mjs
// window.EODB_RELAYS = [];   // with a pipe of your own (EODB_PIPE_WIDE, listed in relays.mjs): use it alone. Only relays in relays.mjs carry browsing (browse-hops.mjs)
//   outlook:<tenant>/<application id>   the person's own Microsoft 365 / Outlook mailbox through Graph (app/outlook.mjs); jmap:api.fastmail.com   their Fastmail (app/jmap.mjs). Both are added from the app.
// window.EODB_MS_APP = '11111111-2222-3333-4444-555555555555';   // your Microsoft application id (public, no secret): the first screen's "I kept this space in my email" uses it instead of asking
// window.EODB_GOOGLE_CLIENT_ID = '123456789012-abc.apps.googleusercontent.com';   // your Google "Web application" client id (public, no secret), for Sign in with Gmail in Mail: see GMAIL.md
window.EODB_ROUTES = ['mailbox:https://mail.example.org#PUT-THE-TOKEN-HERE'];
