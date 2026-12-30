# A website on your own server

`app/site-server.mjs` serves one public website. It holds no password and nothing private. A new version is taken only if it is signed by the website's own key and is newer. **Nothing here has been run on a real server yet.**

## Steps
1. In the app: Website, **Your server**. Type the address and copy the line it shows.
2. Paste the line on the server. It needs Linux with systemd; it installs Node and Caddy if they are missing (Debian, Ubuntu).
3. Point the domain at the server: an `A` record with its address.
4. Press **Connect**, then **Publish**.

## Cloudflare in front (best against floods)
A flood that fills your line can only be stopped before it reaches you. Cloudflare's free plan does that and hides the server's address. Cloudflare can then read and change what passes, as any host can.
1. Use the line that ends in `cloudflare`.
2. In Cloudflare: Networks, Tunnels, make one, and run the command it gives you on the server.
3. Give the tunnel your domain, with the service `http://localhost:8795`.
4. Let nothing in from outside: close ports 80 and 443.

## What it does by itself
| Trouble | What it does |
|---|---|
| One visitor asks too much | Slows that connection for ten seconds |
| Far more than usual, from a few | Each connection gets a quarter, until it passes |
| A crowd | Serves it: many people is not an attack |
| More than it can carry | Turns some away, stays up |
| Slow or silent connections | Cut off |
| A false or old version | Refused |
| The server is down | People who have visited before still see the site, from your other copies |

It keeps no log and no addresses. The limits are typed in, not measured (`LIMITS`); `app/test/site-server-drill.test.mjs` attacks it with each of these.

It does not stop a flood bigger than your line, and does not share what it sees with other servers.
