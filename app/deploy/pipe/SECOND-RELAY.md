# Run a second relay

Foldbase reads web sites through a relay, so the site does not see who is asking. With one relay, whoever runs it could see who went where. With two, run by **different people**, neither is told both. You would be the other person.

## What you can and cannot see
- For some people your relay may be the **first**: it could see their network address and which other relay they use. It is not told the site, but how much passes and when can give hints.
- For others it is the **second**: it could see the site's name and the other relay's address. It is not told the person.
- Never a page, a search or a password: those pass through locked.
- It writes none of this down.
- Together, you and whoever runs the other relay could work it out. So could someone who watches both. **Please never compare notes with them.**

## Before you say yes
- **A server usually costs its owner money**, every month, and so may a name. Foldbase does not pay for it.
- **Sites see your server's address.** If someone misuses it, the complaint comes to you, or to the company you rent from. Check that the company allows this.
- You run a program that we wrote: [server.mjs](../../pipe/server.mjs). Have someone you trust read it if you like. **The set-up line fetches it from our site and runs it with full rights, so running it trusts us with the whole server.** So nothing else should be on it.

## What you need
1. A small server with nothing else on it: Debian 12 or later, or Ubuntu 24.04 or later, with its own IPv4 address. The smallest is enough to start. **Rent it from another company than the first relay's**: ask us which.
2. A name **of your own** for it, such as `relay.example.org`, with an A record that points to the server. Not a name we give you: whoever controls the name could take your place. Leave any "proxy" option for it off.
3. Ports 80 and 443 open, if the company has a firewall page.

**Nobody else should have a login to the server or the name.** Above all not whoever runs the first relay, not even to help. If you are stuck, ask, and type the answer yourself.

## Set it up
Sign in to your server and run this, with your name in place of `relay.example.org`:

```
curl -fsSL https://foldbase.org/deploy/pipe/second-relay.sh -o second-relay.sh && sudo bash second-relay.sh relay.example.org
```

It takes a few minutes and ends with `It works`. It asks for no password or key of ours or yours, except that `sudo` may ask for the server's own. If a web server is already there, it stops and changes nothing.

Then tell us two things: the address it shows, and the name to show for who runs it (it need not be your own name; it will be public). We check that you are not us, and add it to the list by hand. Until then nobody can use it.

## Later
- **Check it:** `sudo bash second-relay.sh check`, or open `https://relay.example.org/health`: it says `ok`.
- **When we say that the list has changed:** `sudo bash second-relay.sh list`. It fetches the list and no program, and shows what changes.
- **When we say that the program has changed:** run the "Set it up" line again. It shows the new program's checksum.
- **Once a month:** `sudo apt-get update && sudo apt-get upgrade`
- **Pause it:** `sudo systemctl stop foldbase-relay`. **Go on:** `sudo systemctl start foldbase-relay`
- **Remove it:** `sudo bash second-relay.sh remove`. It says what it leaves. Tell us first if you can, so that nobody is left waiting. Then end the rental, or it goes on costing money.

## Good to know
- The web server and the relay keep no log, and their memory does not go to swap. The company you rent from can still see which addresses connect, and, on its network, the names of the sites this relay opens.
- Sites' names are looked up by a name server on your server (unbound), not your company's. The root and each site's own name servers still see the names asked of them.
- Please do not turn on logs, traffic recording or a monitoring tool that keeps addresses.
