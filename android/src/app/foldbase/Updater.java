package app.foldbase;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Brings the pages up to what foldbase.org serves, and says which release of the app itself is the newest. Not Android's: tested on any JVM. */
final class Updater {
    /** a way to ask, and what the connection is */
    interface Net {
        /** what is at this path of the site; an answer other than 200 is an IOException */
        InputStream get(String path) throws IOException;
        boolean metered();
        /** the person asked the phone to use less data */
        boolean sparing();
    }

    enum Did { CURRENT, READY, WAITS, FAILED }

    static final long PATIENCE_MS = 3L * 24 * 60 * 60 * 1000;   // typed gap: hand-set. How long large files wait for a connection that is not metered

    private static final long MUCH = 4L * 1024 * 1024;   // typed gap: hand-set. Many small files together are a large change

    private static final Pattern SHA = Pattern.compile("\"sha\"\\s*:\\s*\"([0-9a-f]{40})\"");   // regex-ok: a commit id in version.json
    private static final Pattern RELEASE = Pattern.compile("/releases/tag/android-([1-9][0-9]{0,8})$");   // regex-ok: where GitHub's "latest" leads

    private final Copies copies;
    private final Net net;
    String why = "";

    Updater(Copies copies, Net net) {
        this.copies = copies;
        this.net = net;
    }

    /**
     * May this much be fetched now? Large files wait for a connection that is not metered, but not for ever, unless the person asked for less data to be used.
     * They are never left out of a version that is shown: the whole version waits for them.
     */
    static boolean may(boolean large, boolean metered, boolean sparing, long waitedMs) {
        return !metered || !sparing && (!large || waitedMs >= PATIENCE_MS);
    }

    /** one look at the site. It never throws, and until every file is here and checked nothing has changed. */
    Did pages(long now) {
        try {
            Matcher m = SHA.matcher(new String(all("version.json?at=" + now, 4096), StandardCharsets.UTF_8));
            if (!m.find()) throw new IOException("the site does not say its version");
            if (!copies.wants(m.group(1))) return Did.CURRENT;
            if (copies.resting(m.group(1), now)) throw new IOException("that version could not be fetched: tried again later");
            byte[] bytes = all("files.txt?v=" + m.group(1), FileList.MAX_BYTES);
            FileList list = FileList.parse(bytes);
            if (!list.sha.equals(m.group(1))) throw new IOException("the site is being published");
            if (!copies.wants(list)) return Did.CURRENT;

            List<String> missing = new ArrayList<>();
            Set<String> hashes = new HashSet<>();
            boolean large = false;
            long bytesToCome = 0;
            for (Map.Entry<String, FileList.Entry> f : list.files.entrySet()) {
                if (copies.has(f.getValue()) || !hashes.add(f.getValue().hash)) continue;
                missing.add(f.getKey());
                large |= f.getValue().large;
                bytesToCome += f.getValue().size;
            }
            large |= bytesToCome > MUCH;
            if (!missing.isEmpty() && mustWait(large, now)) return Did.WAITS;
            if (!copies.room(list, bytesToCome)) throw new IOException("little room left on this phone");
            boolean came = false;
            for (String path : missing) {
                FileList.Entry e = list.files.get(path);
                // the hash in the address: a cache on the way that still has the file from before the last publishing is not asked for that one
                try (InputStream in = net.get(encode(path) + "?v=" + e.hash.substring(0, 16))) {
                    copies.keep(e, in);
                    came = true;
                } catch (IOException x) {
                    if (!came) copies.failed(list.sha, now);   // this look brought nothing
                    throw new IOException(path + ": " + x.getMessage());
                }
                if (mustWait(large, now)) return Did.WAITS;   // the Wi-Fi went; what came is kept
            }
            copies.ready(bytes, list);
            return Did.READY;
        } catch (IOException e) {
            why = String.valueOf(e.getMessage());
            return Did.FAILED;
        }
    }

    private boolean mustWait(boolean large, long now) {
        return net.metered() && !may(large, true, net.sparing(), large ? now - copies.waitingSince(now) : 0);
    }

    private byte[] all(String path, int max) throws IOException {
        try (InputStream in = net.get(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] some = new byte[16 * 1024];
            for (int got; (got = in.read(some)) >= 0; ) {
                out.write(some, 0, got);
                if (out.size() > max) throw new IOException(path + " is too long");
            }
            return out.toByteArray();
        }
    }

    /** a path as it goes in an address */
    static String encode(String path) {
        StringBuilder s = new StringBuilder();
        for (byte b : path.getBytes(StandardCharsets.UTF_8)) {
            char c = (char) (b & 255);
            if (c < 128 && (Character.isLetterOrDigit(c) || "/-_.~@".indexOf(c) >= 0)) s.append(c);
            else s.append(String.format("%%%02X", (int) c));
        }
        return s.toString();
    }

    /** the versionCode of a release, from the address GitHub's "latest release" leads to (.../tag/android-789); 0 for any other */
    static int releaseCode(String location) {
        Matcher m = RELEASE.matcher(location == null ? "" : location);
        return m.find() ? Integer.parseInt(m.group(1)) : 0;
    }

    /** null if this APK may take the place of the running one, or why not. Android checks the same again when it installs. */
    static String refuse(String name, long code, Set<String> signers, String ownName, long ownCode, Set<String> ownSigners) {
        if (!ownName.equals(name)) return "another app";
        if (code <= ownCode) return "not newer";
        if (ownSigners.isEmpty() || !ownSigners.equals(signers)) return "signed by someone else";
        return null;
    }
}
