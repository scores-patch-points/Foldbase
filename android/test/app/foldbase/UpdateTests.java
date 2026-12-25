package app.foldbase;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/** How the pages update, with a site and an APK that are both in memory. */
final class UpdateTests {
    private static final long DAY = 24L * 60 * 60 * 1000;

    private static byte[] utf8(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    private static String sha(char c) { return String.valueOf(c).repeat(40); }

    /** path, text, path, text... A path that starts with ! is a large file. */
    private static Map<String, String> files(String... pairs) {
        Map<String, String> m = new TreeMap<>();
        for (int i = 0; i < pairs.length; i += 2) m.put(pairs[i], pairs[i + 1]);
        return m;
    }

    private static byte[] list(char commit, int n, Map<String, String> files) throws Exception {
        StringBuilder s = new StringBuilder("foldbase-files 1\ncommit " + sha(commit) + " " + n + " 2026-12-25\n");
        for (Map.Entry<String, String> f : files.entrySet()) {
            byte[] b = utf8(f.getValue());
            boolean large = f.getKey().startsWith("!");
            s.append(large ? "large " : "app ").append(Finder.hex(MessageDigest.getInstance("SHA-256").digest(b))).append(' ').append(b.length).append(' ').append(f.getKey().substring(large ? 1 : 0)).append('\n');
        }
        return utf8(s + "end " + files.size() + "\n");
    }

    private static String text(InputStream in) throws IOException {
        if (in == null) return null;
        try (in) { return new String(in.readAllBytes(), StandardCharsets.UTF_8); }
    }

    /** a phone and the site it asks */
    private static final class Phone implements Updater.Net {
        final File dir = Files.createTempDirectory("foldbase-copies").toFile();
        Map<String, String> apk;
        byte[] apkList;
        Copies copies;
        Updater updater;
        char commit;
        byte[] list;
        Map<String, String> site;
        final Set<String> asked = new HashSet<>();
        boolean metered, sparing, offline;

        Phone(int n, Map<String, String> apk) throws Exception { install('0', n, apk); }

        void install(char commit, int n, Map<String, String> files) throws Exception {
            apk = files;
            apkList = list(commit, n, files);
            open();
        }

        /** the app's process starts */
        void open() throws IOException {
            copies = new Copies(dir, FileList.parse(apkList), path -> {
                if (path.equals("config.js")) return new ByteArrayInputStream(utf8("the APK's"));
                String f = apk.containsKey(path) ? apk.get(path) : apk.get("!" + path);
                if (f == null) throw new FileNotFoundException(path);
                return new ByteArrayInputStream(utf8(f));
            });
            updater = new Updater(copies, this);
        }

        void publish(char commit, int n, Map<String, String> files) throws Exception {
            this.commit = commit;
            site = files;
            list = UpdateTests.list(commit, n, files);
        }

        @Override
        public InputStream get(String address) throws IOException {
            if (offline) throw new IOException("no network");
            String path = address.replaceAll("\\?.*", "");
            asked.add(path);
            if (path.equals("version.json")) return new ByteArrayInputStream(utf8("{\"sha\":\"" + sha(commit) + "\",\"at\":\"x\"}"));
            if (path.equals("files.txt")) return new ByteArrayInputStream(list);
            String f = site.containsKey(path) ? site.get(path) : site.get("!" + path);
            if (f == null) throw new IOException("404");
            return new ByteArrayInputStream(utf8(f));
        }

        @Override public boolean metered() { return metered; }
        @Override public boolean sparing() { return sparing; }

        Updater.Did look() { return updater.pages(DAY); }

        String front() throws IOException { return text(copies.start().open("index.html")); }
    }

    static void all() {
        ShellTests.test("a list that is cut short, or not one, is refused", () -> {
            byte[] good = list('a', 5, files("index.html", "x", "b.js", "y"));
            FileList l = FileList.parse(good);
            ShellTests.is(l.n, 5, "the count");
            ShellTests.is(l.files.size(), 2, "its files");
            String s = new String(good, StandardCharsets.UTF_8);
            for (String bad : new String[] { "", "<html>404</html>", s.substring(0, s.length() - 6), s.replace("end 2", "end 3"), s + "more\n", s.replace("index.html", "other.html"), s.replace("commit a", "commit g"),
                    s.replace(" 1 b.js", " -1 b.js"), s.replace(" 1 b.js", " 99999999999 b.js"), s.replace(" 5 ", " many ") }) {
                ShellTests.throwsIO(() -> FileList.parse(utf8(bad)), "taken: " + bad);
            }
        });

        ShellTests.test("a new version: only what changed is fetched, it shows from the next start, and the phone's own config.js stays", () -> {
            Phone p = new Phone(5, files("index.html", "one", "same.js", "same", "moved.js", "moved"));
            Copies.Shown before = p.copies.start();
            Map<String, String> next = files("index.html", "two", "same.js", "same", "new/place.js", "moved", "config.js", "the site's");
            p.publish('a', 6, next);
            ShellTests.is(p.look(), Updater.Did.READY, "fetched");
            ShellTests.is(p.asked, new HashSet<>(java.util.Arrays.asList("version.json", "files.txt", "index.html")), "asked for");
            ShellTests.is(text(before.open("index.html")), "one", "the open page is not changed under itself");
            Copies.Shown now = p.copies.start();
            ShellTests.is(text(now.open("index.html")), "two", "after a start");
            ShellTests.is(text(now.open("same.js")), "same", "from the APK");
            ShellTests.is(text(now.open("new/place.js")), "moved", "from the APK, where it had another name");
            ShellTests.is(text(now.open("moved.js")), null, "gone from the new version, so gone");
            ShellTests.is(text(now.open("config.js")), "the APK's", "config.js");
            p.copies.opened();
            ShellTests.is(p.look(), Updater.Did.CURRENT, "nothing more to do");
            p.open();
            ShellTests.is(p.front(), "two", "after the process ended");
            p.offline = true;
            ShellTests.is(p.look(), Updater.Did.FAILED, "no network");
            ShellTests.is(p.front(), "two", "and it opens all the same");
        });

        ShellTests.test("a half-published site is refused, what did come is kept, and a later look finishes it", () -> {
            Phone p = new Phone(5, files("index.html", "one", "b.js", "one"));
            p.publish('a', 6, files("index.html", "two", "b.js", "two"));
            p.site = files("index.html", "two", "b.js", "one");   // one file is still the old one
            ShellTests.is(p.look(), Updater.Did.FAILED, "refused");
            ShellTests.is(p.front(), "one", "nothing changed");
            p.site = files("index.html", "two", "b.js", "two, and more");
            ShellTests.is(p.look(), Updater.Did.FAILED, "longer than the list says");
            byte[] whole = p.list;
            p.list = list('b', 7, files("index.html", "two"));   // the version and the list disagree
            ShellTests.is(p.look(), Updater.Did.FAILED, "refused too");
            p.list = whole;
            p.asked.clear();
            p.site = files("index.html", "two", "b.js", "two");
            ShellTests.is(p.look(), Updater.Did.READY, "whole");
            ShellTests.yes(!p.asked.contains("index.html"), "the file that had come was not fetched again");
            ShellTests.is(p.front(), "two", "shown");
        });

        ShellTests.test("a version that does not open is taken back and not tried again; the next one is", () -> {
            Phone p = new Phone(5, files("index.html", "one"));
            p.publish('a', 6, files("index.html", "two"));
            p.look();
            p.front();
            p.copies.opened();
            p.publish('b', 7, files("index.html", "broken"));
            p.look();
            ShellTests.is(p.front(), "broken", "on trial");
            ShellTests.yes(p.copies.onTrial(), "on trial");
            ShellTests.is(text(p.copies.back().open("index.html")), "two", "the one before");
            ShellTests.is(p.look(), Updater.Did.CURRENT, "that commit is left alone");
            p.open();
            ShellTests.is(p.front(), "two", "after a start too");
            p.publish('c', 8, files("index.html", "mended"));
            ShellTests.is(p.look(), Updater.Did.READY, "a newer one is taken");
            ShellTests.is(p.front(), "mended", "and shown");
        });

        ShellTests.test("a version that ends the app each time is taken back after a few starts", () -> {
            Phone p = new Phone(5, files("index.html", "one"));
            p.publish('a', 6, files("index.html", "broken"));
            p.look();
            for (int i = 0; i < Copies.STARTS; i++) {
                p.open();
                ShellTests.is(p.front(), "broken", "start " + i);
            }
            p.open();
            ShellTests.is(p.front(), "one", "the APK's own");
            ShellTests.is(p.look(), Updater.Did.CURRENT, "not tried again");
        });

        ShellTests.test("never back: an older site is not followed, and a newer APK shows its own pages", () -> {
            Phone p = new Phone(5, files("index.html", "five"));
            p.publish('a', 4, files("index.html", "four"));
            ShellTests.is(p.look(), Updater.Did.CURRENT, "older than the APK");
            p.publish('b', 6, files("index.html", "six"));
            p.look();
            ShellTests.is(p.front(), "six", "newer");
            p.copies.opened();
            p.publish('c', 5, files("index.html", "again five"));
            ShellTests.is(p.look(), Updater.Did.CURRENT, "older than what is shown");
            p.install('d', 9, files("index.html", "nine"));
            ShellTests.is(p.front(), "nine", "the new APK's");
            p.publish('b', 6, files("index.html", "six"));
            ShellTests.is(p.look(), Updater.Did.CURRENT, "the site is behind");
        });

        ShellTests.test("a kept file that is lost or cut short: the APK's pages open, and the version is fetched again", () -> {
            Phone p = new Phone(5, files("index.html", "one"));
            p.publish('a', 6, files("index.html", "two"));
            p.look();
            p.front();
            p.copies.opened();
            for (File f : new File(p.dir, "files").listFiles()) Files.write(f.toPath(), utf8("t"));
            p.open();
            ShellTests.is(p.front(), "one", "still opens");
            ShellTests.is(p.look(), Updater.Did.READY, "fetched again");
            ShellTests.is(p.front(), "two", "whole");
            Files.write(new File(p.dir, "state").toPath(), new byte[] { 0, 1, '\\', 'u', 'z' });
            p.open();
            ShellTests.is(p.front(), "one", "an unreadable state");
        });

        ShellTests.test("files no version uses are deleted, and the one to go back to is kept", () -> {
            Phone p = new Phone(5, files("index.html", "one"));
            for (int i = 0; i < 4; i++) {
                p.publish((char) ('a' + i), 6 + i, files("index.html", "version " + i));
                p.look();
                p.front();
                p.copies.opened();
            }
            ShellTests.is(new File(p.dir, "files").list().length, 3, "files");
            p.publish('f', 20, files("index.html", "broken"));
            p.look();
            p.front();
            ShellTests.is(text(p.copies.back().open("index.html")), "version 3", "back to the one before");
        });

        ShellTests.test("a metered connection: small changes come at once; large ones hold the whole version back, for some days, and never leave a hole", () -> {
            Phone p = new Phone(5, files("index.html", "one", "!editor.js", "one"));
            p.metered = true;
            p.publish('a', 6, files("index.html", "two", "!editor.js", "one"));
            ShellTests.is(p.look(), Updater.Did.READY, "small");
            ShellTests.is(p.front(), "two", "shown");
            p.copies.opened();
            p.publish('b', 7, files("index.html", "three", "!editor.js", "three"));
            p.asked.clear();
            ShellTests.is(p.look(), Updater.Did.WAITS, "large");
            ShellTests.yes(!p.asked.contains("index.html") && !p.asked.contains("editor.js"), "nothing was spent on it");
            Copies.Shown now = p.copies.start();
            ShellTests.is(text(now.open("index.html")) + text(now.open("editor.js")), "twoone", "one whole version");
            p.sparing = true;
            ShellTests.is(p.updater.pages(DAY + Updater.PATIENCE_MS), Updater.Did.WAITS, "less data was asked for: it goes on waiting");
            p.sparing = false;
            ShellTests.is(p.updater.pages(DAY + Updater.PATIENCE_MS - 1), Updater.Did.WAITS, "not yet");
            ShellTests.is(p.updater.pages(DAY + Updater.PATIENCE_MS), Updater.Did.READY, "long enough");
            now = p.copies.start();
            ShellTests.is(text(now.open("index.html")) + text(now.open("editor.js")), "threethree", "one whole version");
        });

        ShellTests.test("the app itself: which release is newest, and what may take its place", () -> {
            ShellTests.is(Updater.releaseCode("https://github.com/scores-patch-points/Foldbase/releases/tag/android-789"), 789, "a release");
            for (String other : new String[] { null, "", "https://github.com/x/y/releases", "https://github.com/x/y/releases/tag/mac-789", "https://github.com/x/y/releases/tag/android-0", "https://github.com/x/y/releases/tag/android-7x",
                    "https://github.com/x/y/releases/tag/android-9999999999" }) ShellTests.is(Updater.releaseCode(other), 0, "not one: " + other);
            Set<String> us = Collections.singleton("us"), them = Collections.singleton("them"), both = new HashSet<>(java.util.Arrays.asList("us", "them")), nobody = Collections.emptySet();
            ShellTests.is(Updater.refuse("app.foldbase", 8, us, "app.foldbase", 7, us), null, "taken");
            ShellTests.is(Updater.refuse("app.other", 8, us, "app.foldbase", 7, us), "another app", "name");
            ShellTests.is(Updater.refuse("app.foldbase", 7, us, "app.foldbase", 7, us), "not newer", "the same");
            for (Set<String> s : java.util.Arrays.asList(them, both, nobody)) ShellTests.is(Updater.refuse("app.foldbase", 8, s, "app.foldbase", 7, us), "signed by someone else", "signer");
            ShellTests.is(Updater.refuse("app.foldbase", 8, nobody, "app.foldbase", 7, nobody), "signed by someone else", "no signers at all");
            ShellTests.is(Updater.encode("a b/\u00e9@1.js"), "a%20b/%C3%A9@1.js", "an address");
        });
    }
}
