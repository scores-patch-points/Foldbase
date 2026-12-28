package app.foldbase;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/** The parts of the shell that are not Android's, on any JVM: `node --test android/test/*.test.mjs` compiles and runs this. */
public final class ShellTests {
    private static int failed, ran;

    private static void browser() {
        test("the browser goes to the web and never to the app's own address", () -> {
            yes(Web.allowed("https://example.com/a?b#c") && Web.allowed("http://example.com") && Web.allowed("about:blank"), "web pages");
            for (String no : new String[] { "file:///etc/hosts", "content://x/y", "javascript:alert(1)", "data:text/html,x", "intent://x", "foldbase://link#join=x", null,
                    Site.HOME, "http://" + Site.HOST + "/index.html", "https://user@" + Site.HOST.toUpperCase(java.util.Locale.ROOT) + ":443/x", "https://" + Site.HOST + "./x", "https://appassets%2Eandroidplatform.net/" })
                yes(!Web.allowed(no), "refused: " + no);
            yes(Web.allowed("https://example.com/?u=https://" + Site.HOST + "/"), "the name in a query is only words");
        });
        test("a downloaded file's name stays inside Downloads", () -> {
            is(Web.fileName("../../etc/passwd"), "passwd", "no folders");
            is(Web.fileName("..\\.hidden"), "hidden", "not hidden");
            is(Web.fileName("a\u0000b\u202egpj.exe"), "abgpj.exe", "no control or direction marks");
            is(Web.fileName("r\u00e9sum\u00e9 \u65e5\u672c.pdf"), "r\u00e9sum\u00e9 \u65e5\u672c.pdf", "any language");
            is(Web.fileName(""), "download", "never empty");
            is(Web.fileName("x".repeat(400) + ".pdf").length(), 120, "not too long");
        });
    }

    interface Body { void run() throws Exception; }

    static void test(String name, Body body) {
        ran++;
        try {
            body.run();
            System.out.println("ok - " + name);
        } catch (Throwable e) {
            failed++;
            System.out.println("not ok - " + name + "\n    " + e);
        }
    }

    static void is(Object got, Object want, String what) {
        if (!java.util.Objects.equals(got, want)) throw new AssertionError(what + ": got " + got + ", wanted " + want);
    }

    static void yes(boolean b, String what) {
        if (!b) throw new AssertionError(what);
    }

    static void throwsIO(Body body, String what) throws Exception {
        try {
            body.run();
        } catch (IOException e) {
            return;
        }
        throw new AssertionError(what + ": nothing was thrown");
    }

    /** two ends of a real stream, standing in for a Bluetooth socket */
    private static Socket[] pair() throws IOException {
        try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            Socket a = new Socket(server.getInetAddress(), server.getLocalPort());
            Socket b = server.accept();
            a.setSoTimeout(5000);
            b.setSoTimeout(5000);
            return new Socket[] { a, b };
        }
    }

    private static final class Said implements Link.Events {
        final LinkedBlockingQueue<String> texts = new LinkedBlockingQueue<>(), gone = new LinkedBlockingQueue<>();
        volatile int moved;

        public void text(Link link, String text) { texts.add(text); }
        public void moved(Link link) { moved++; }
        public void gone(Link link) { gone.add("gone"); }
    }

    private static final class Page {
        final LinkedBlockingQueue<String> heard = new LinkedBlockingQueue<>();

        String next(String what) throws InterruptedException {
            for (;;) {
                String m = heard.poll(5, TimeUnit.SECONDS);
                if (m == null) throw new AssertionError("the page never heard " + what);
                if (!m.startsWith("busy ")) return m;
            }
        }
    }

    private static final class Air implements Bridge.Radio {
        final List<String> did = java.util.Collections.synchronizedList(new ArrayList<>());

        public void start() { did.add("start"); }
        public void stop() { did.add("stop"); }
        public void ask() { did.add("ask"); }
        public void refused(String tag) { did.add("refused " + tag); }
        public void closed(String tag) { did.add("closed " + tag); }
        public void count(int links) { did.add("count " + links); }
    }

    private static byte[] read(InputStream in) throws IOException {
        return Frames.read(in, () -> { });
    }

    private static void write(OutputStream out, String text) throws IOException {
        Frames.write(out, text.getBytes("UTF-8"), 4096, () -> { });
    }

    public static void main(String[] args) throws Exception {
        browser();
        test("a frame is 4 bytes of length, big end first, then the bytes: what app/tcp.mjs reads", () -> {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            write(out, "abc");
            is(Arrays.toString(out.toByteArray()), "[0, 0, 0, 3, 97, 98, 99]", "on the wire");
        });

        test("messages come out as they went in, whatever size and however the stream is cut up", () -> {
            byte[] big = new byte[2_000_000];
            new java.util.Random(1).nextBytes(big);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            Frames.write(out, big, 990, () -> { });
            Frames.write(out, new byte[0], 990, () -> { });
            write(out, "café ✓");
            InputStream slow = new ByteArrayInputStream(out.toByteArray()) {
                @Override public synchronized int read(byte[] b, int off, int len) { return super.read(b, off, Math.min(len, 7)); }
            };
            yes(Arrays.equals(read(slow), big), "the big one");
            is(read(slow).length, 0, "the empty one");
            is(new String(read(slow), "UTF-8"), "café ✓", "the text");
            is(read(slow), null, "then the end");
        });

        test("a stream that ends inside a message, or claims an impossible length, is an error", () -> {
            throwsIO(() -> read(new ByteArrayInputStream(new byte[] { 0, 0 })), "half a length");
            throwsIO(() -> read(new ByteArrayInputStream(new byte[] { 0, 0, 0, 5, 1, 2 })), "half a body");
            // one byte over the limit, with all of it there to be read: only the limit can refuse it
            int over = Frames.MAX + 1;
            byte[] tooLong = new byte[4 + over];
            tooLong[0] = (byte) (over >>> 24);
            tooLong[1] = (byte) (over >>> 16);
            tooLong[2] = (byte) (over >>> 8);
            tooLong[3] = (byte) over;
            throwsIO(() -> read(new ByteArrayInputStream(tooLong)), "over the limit");
            throwsIO(() -> read(new ByteArrayInputStream(new byte[] { -1, -1, -1, -1 })), "less than nothing");
            throwsIO(() -> Frames.write(new ByteArrayOutputStream(), new byte[Frames.MAX + 1], 4096, () -> { }), "too large to send");
        });

        test("a link carries text both ways in order, and says once that it is gone", () -> {
            Socket[] s = pair();
            Said a = new Said(), b = new Said();
            Link la = new Link(1, s[0].getInputStream(), s[0].getOutputStream(), s[0], a);
            Link lb = new Link(2, s[1].getInputStream(), s[1].getOutputStream(), s[1], b);
            la.start();
            lb.start();
            for (int i = 0; i < 50; i++) la.send("to b " + i);
            lb.send("to a\nover two lines");
            for (int i = 0; i < 50; i++) is(b.texts.poll(5, TimeUnit.SECONDS), "to b " + i, "message " + i);
            is(a.texts.poll(5, TimeUnit.SECONDS), "to a\nover two lines", "the other way");
            la.close();
            la.close();
            is(a.gone.poll(5, TimeUnit.SECONDS), "gone", "this side");
            is(b.gone.poll(5, TimeUnit.SECONDS), "gone", "the other side");
            Thread.sleep(100);
            is(a.gone.size() + b.gone.size(), 0, "and only once each");
            la.send("after the end");
            is(b.texts.poll(100, TimeUnit.MILLISECONDS), null, "nothing after the end");
        });

        test("bytes moving are reported before a message is whole", () -> {
            Socket[] s = pair();
            Said b = new Said();
            new Link(1, s[1].getInputStream(), s[1].getOutputStream(), s[1], b).start();
            s[0].getOutputStream().write(new byte[] { 0, 0, 1, 0, 42 });
            s[0].getOutputStream().flush();
            for (int i = 0; i < 100 && b.moved == 0; i++) Thread.sleep(10);
            yes(b.moved > 0, "said that it moved");
            is(b.texts.size(), 0, "with no message yet");
            s[0].close();
        });

        test("a connection made when the page has not asked for the radio is closed and never mentioned", () -> {
            Air air = new Air();
            Bridge bridge = new Bridge(air);
            Page page = new Page();
            bridge.page(page.heard::add);
            is(page.next("the radio's state"), "radio stopped", "state");
            Socket[] s = pair();
            is(bridge.connected(s[0].getInputStream(), s[0].getOutputStream(), s[0], "aa"), false, "refused");
            yes(s[0].isClosed(), "closed");
            is(page.heard.size(), 0, "nothing said");
        });

        test("the page hears of a link, then what arrives on it; what the page sends goes out whole", () -> {
            Air air = new Air();
            Bridge bridge = new Bridge(air);
            Page page = new Page();
            bridge.page(page.heard::add);
            page.next("state");
            bridge.fromPage("start");
            yes(air.did.contains("start"), "the radio was started");
            Socket[] s = pair();
            write(s[1].getOutputStream(), "already waiting");
            is(bridge.connected(s[0].getInputStream(), s[0].getOutputStream(), s[0], "aa"), true, "taken");
            is(page.next("open"), "open 1", "first the link");
            is(page.next("data"), "data 1\nalready waiting", "then the data");
            bridge.fromPage("send 1\n{\"a\":\"line\\n\"}\nand another");
            is(new String(read(s[1].getInputStream()), "UTF-8"), "{\"a\":\"line\\n\"}\nand another", "all after the first line");
            bridge.fromPage("send 7\nnobody");
            bridge.fromPage("send x\nnobody");
            bridge.fromPage("nonsense");
            bridge.fromPage("");
            bridge.fromPage(null);
            bridge.fromPage("drop 1");
            is(page.next("gone"), "gone 1", "dropped");
            is(read(s[1].getInputStream()), null, "and the other side sees the end");
            yes(air.did.contains("closed aa") && !air.did.contains("refused aa"), "closed, not refused");
            yes(air.did.contains("count 1") && air.did.contains("count 0"), "the radio knows how many are open");
        });

        test("a phone the page refuses is reported to the radio by its tag", () -> {
            Air air = new Air();
            Bridge bridge = new Bridge(air);
            Page page = new Page();
            bridge.page(page.heard::add);
            bridge.fromPage("start");
            Socket[] s = pair();
            bridge.connected(s[0].getInputStream(), s[0].getOutputStream(), s[0], "bb");
            bridge.fromPage("refuse 1");
            yes(air.did.indexOf("refused bb") >= 0 && air.did.indexOf("refused bb") < air.did.indexOf("closed bb"), "refused before closed: " + air.did);
        });

        test("loading a page again ends the old page's links and radio, and the new page is told nothing of them", () -> {
            Air air = new Air();
            Bridge bridge = new Bridge(air);
            Page first = new Page(), second = new Page();
            bridge.page(first.heard::add);
            bridge.fromPage("start");
            bridge.state("on");
            Socket[] s = pair();
            bridge.connected(s[0].getInputStream(), s[0].getOutputStream(), s[0], "cc");
            bridge.page(second.heard::add);
            yes(s[0].isClosed(), "the link is closed");
            yes(air.did.lastIndexOf("stop") > air.did.indexOf("start"), "the radio is stopped");
            is(second.next("state"), "radio on", "it is told only how the radio stands");
            is(second.heard.poll(100, TimeUnit.MILLISECONDS), null, "and nothing of the old link");
            Socket[] t = pair();
            is(bridge.connected(t[0].getInputStream(), t[0].getOutputStream(), t[0], "dd"), false, "until it asks");
        });

        test("an advertisement says a port and a number, in 9 bytes", () -> {
            byte[] id = { 1, 2, 3, 4, 5, 6 };
            byte[] a = Finder.advert(0x0123, id);
            is(a.length, 9, "length");
            Finder.Seen seen = Finder.parse(a);
            is(seen.psm, 0x0123, "port");
            is(seen.tag, "010203040506", "number");
            is(Finder.parse(null), null, "nothing");
            is(Finder.parse(new byte[8]), null, "too short");
            is(Finder.parse(new byte[] { 2, 0, 1, 1, 2, 3, 4, 5, 6 }), null, "another version");
            is(Finder.parse(new byte[] { 1, 0, 0, 1, 2, 3, 4, 5, 6 }), null, "no port");
        });

        byte[] small = { 0, 0, 0, 0, 0, 1 }, large = { (byte) 200, 0, 0, 0, 0, 0 };

        test("of two phones the one with the smaller number connects; the other only if it never does", () -> {
            Finder.Seen theLarge = Finder.parse(Finder.advert(9, large)), theSmall = Finder.parse(Finder.advert(9, small));
            Finder s = new Finder(small), l = new Finder(large);
            is(s.dial(theLarge, 1000), true, "the smaller at once");
            is(s.dial(theLarge, 1001), false, "and only once");
            is(l.dial(theSmall, 1000), false, "the larger waits");
            is(l.dial(theSmall, 1000 + Finder.PATIENCE - 1), false, "still");
            is(l.dial(theSmall, 1000 + Finder.PATIENCE), true, "then does it itself");
            is(s.dial(theSmall, 1000), false, "never to itself");
        });

        test("a phone that connected to us is not connected to again", () -> {
            Finder l = new Finder(large);
            Finder.Seen theSmall = Finder.parse(Finder.advert(9, small));
            l.dial(theSmall, 0);
            l.connected(theSmall.tag);
            is(l.dial(theSmall, 10 * Finder.PATIENCE), false, "already linked");
            l.closed(theSmall.tag, 100_000);
            is(l.dial(theSmall, 100_000 + Finder.RETRY), false, "and after it closes the other gets its turn again");
        });

        test("failures wait longer each time, and a phone without the space much longer", () -> {
            Finder s = new Finder(small);
            Finder.Seen other = Finder.parse(Finder.advert(9, large));
            s.dial(other, 0);
            s.failed(other.tag, 0);
            is(s.dial(other, Finder.RETRY - 1), false, "waits");
            is(s.dial(other, Finder.RETRY), true, "tries again");
            s.failed(other.tag, Finder.RETRY);
            is(s.dial(other, Finder.RETRY * 3 - 1), false, "twice as long");
            is(s.dial(other, Finder.RETRY * 3), true, "then again");
            s.refused(other.tag, 50_000);
            s.closed(other.tag, 50_000);
            is(s.dial(other, 50_000 + Finder.REFUSED - 1), false, "refused: left alone");
            is(s.dial(other, 50_000 + Finder.REFUSED), true, "for a while");
        });

        test("a phone that cannot advertise does the connecting itself", () -> {
            Finder l = new Finder(large);
            l.cannotBeSeen();
            is(l.dial(Finder.parse(Finder.advert(9, small)), 0), true, "at once");
        });

        test("the one that connects says who it is", () -> {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            Finder.sayWho(out, large);
            write(out, "then messages");
            InputStream in = new ByteArrayInputStream(out.toByteArray());
            is(Finder.readWho(in), "c80000000000", "the number");
            is(new String(read(in), "UTF-8"), "then messages", "with nothing taken from what follows");
            throwsIO(() -> Finder.readWho(new ByteArrayInputStream(new byte[3])), "cut off");
        });

        test("only files under the app's own pages are served, and no service worker", () -> {
            is(Site.asset("/"), "index.html", "the front");
            is(Site.asset("/vendor/pharos/core.mjs"), "vendor/pharos/core.mjs", "a module");
            is(Site.asset("/sw.js"), null, "no service worker");
            for (String bad : new String[] { "/../x", "/a/../../x", "/./x", "//x", "/a\\..\\x", "x", "", null }) is(Site.asset(bad), null, "refused: " + bad);
            is(Site.mime("www/a.mjs"), "text/javascript", "modules are script");
            is(Site.mime("www/a.wasm"), "application/wasm", "wasm");
        });

        test("an outside address opens only a link to join a space", () -> {
            is(Site.linkPage("join=eodb-join:2:abc_-DEF"), Site.HOME + "#join=eodb-join:2:abc_-DEF", "a join link");
            is(Site.linkPage("pjoin=abcDEF"), Site.HOME + "#pjoin=abcDEF", "a locked one");
            String invite = "i=" + "aB_-".repeat(12);
            is(Site.linkPage(invite), Site.HOME + "#" + invite, "an invite from a person");
            is(Site.linkPage(invite + "&framed=x"), null, "nothing beside it");
            for (String bad : new String[] { null, "", "framed=x", "join=", "join=eodb-join:2:a&framed=x", "join=eodb-join:2:a\"><script>", "file=x" }) is(Site.linkPage(bad), null, "refused: " + bad);
            is(Site.isLink("foldbase", "link", ""), true, "the app's own scheme");
            is(Site.isLink("https", "foldbase.org", "/link.html"), true, "the address only our app is given");
            for (String[] no : new String[][] { { "https", "foldbase.org", "/" }, { "https", "evil.example", "/link.html" }, { "http", "foldbase.org", "/link.html" }, { "foldbase", "other", "" } }) is(Site.isLink(no[0], no[1], no[2]), false, "not a link: " + no[0] + "://" + no[1] + no[2]);
            is(Site.googleAnswer("google=1&state=app-abc&code=4%2F0A"), "google=1&state=app-abc&code=4%2F0A", "a Google sign-in coming back");
            for (String bad : new String[] { null, "", "google=1", "google=1&code=a');alert(1)//", "google=1&key=x", "join=eodb-join:2:abc" }) is(Site.googleAnswer(bad), null, "refused: " + bad);
        });

        UpdateTests.all();

        System.out.println((ran - failed) + " of " + ran + " passed");
        System.exit(failed == 0 ? 0 : 1);
    }
}
