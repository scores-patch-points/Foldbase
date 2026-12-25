package app.foldbase;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * files.txt (tools/site-list.mjs): every file of one version of the pages, with its size and SHA-256. The APK carries one of its own files, and foldbase.org
 * publishes one. Not Android's, so it is tested on any JVM.
 */
final class FileList {
    static final int MAX_BYTES = 4 * 1024 * 1024;   // typed gap: hand-set, like the two below. The list is about 0.15 MB, its largest file 12 MB, all of it 75 MB
    private static final long MAX_FILE = 64L * 1024 * 1024, MAX_ALL = 400L * 1024 * 1024;

    static final class Entry {
        final String hash;
        final long size;
        final boolean large;

        Entry(String hash, long size, boolean large) {
            this.hash = hash;
            this.size = size;
            this.large = large;
        }
    }

    final String sha;
    /** how many commits lead to this one: a later version has more */
    final int n;
    /** the app's own files, by path. What the phone keeps for itself (config.js), sw.js and what only the website has are left out. */
    final Map<String, Entry> files;

    private FileList(String sha, int n, Map<String, Entry> files) {
        this.sha = sha;
        this.n = n;
        this.files = files;
    }

    static boolean isHex(String s, int length) {
        if (s.length() != length) return false;
        for (int i = 0; i < length; i++) if ("0123456789abcdef".indexOf(s.charAt(i)) < 0) return false;
        return true;
    }

    /** anything not exactly as expected is refused, a list cut short included */
    static FileList parse(byte[] bytes) throws IOException {
        try {
            BufferedReader in = new BufferedReader(new InputStreamReader(new ByteArrayInputStream(bytes), StandardCharsets.UTF_8));
            if (!"foldbase-files 1".equals(in.readLine())) throw new IOException("not a list of files");
            String[] commit = String.valueOf(in.readLine()).split(" ");
            if (commit.length < 3 || !commit[0].equals("commit") || !isHex(commit[1], 40)) throw new IOException("the list names no commit");
            int n = Integer.parseInt(commit[2]);
            Map<String, Entry> files = new LinkedHashMap<>();
            int seen = 0;
            long all = 0;
            for (String line; (line = in.readLine()) != null; seen++) {
                String[] part = line.split(" ", 4);
                if (part[0].equals("end")) {
                    if (part.length != 2 || Integer.parseInt(part[1]) != seen || in.readLine() != null) break;
                    if (!files.containsKey("index.html")) throw new IOException("the list has no first page");
                    return new FileList(commit[1], n, Collections.unmodifiableMap(files));
                }
                if (part.length != 4 || !isHex(part[1], 64)) throw new IOException("not a line of the list");
                long size = Long.parseLong(part[2]);
                if (size < 0 || size > MAX_FILE) throw new IOException("a file too large");
                boolean large = part[0].equals("large");
                if (!large && !part[0].equals("app")) continue;
                if (part[3].equals("config.js") || part[3].equals("sw.js")) continue;
                if (Site.asset("/" + part[3]) == null) throw new IOException("a name that leads elsewhere");
                all += size;
                if (all > MAX_ALL) throw new IOException("too much to keep");
                files.put(part[3], new Entry(part[1], size, large));
            }
            throw new IOException("the list is cut short");
        } catch (NumberFormatException e) {
            throw new IOException("not a number in the list");
        }
    }
}
