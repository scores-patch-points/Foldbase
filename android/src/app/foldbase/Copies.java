package app.foldbase;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.function.LongSupplier;

/**
 * The versions of the pages this phone holds: the APK's own, and what came from foldbase.org since. A file is kept once, under its hash, and a version is its
 * list; so a new version costs only what changed, and is never half there. Nothing here touches what the person keeps: that is the web view's, by address.
 *
 *   current   what is shown            next    whole and checked, shown from the next start
 *   previous  what to go back to       bad     did not start: not taken again
 *   trying    how many starts `current` has had without saying that it opened
 *   again     a version that could not be fetched whole: how often, and when to try it next
 */
final class Copies {
    /** the APK's own files */
    interface Apk { InputStream open(String path) throws IOException; }

    /** one version, as it is being shown: it does not change under a page that is open */
    final class Shown {
        final FileList list;
        final boolean own;   // the APK's

        private Shown(FileList list, boolean own) {
            this.list = list;
            this.own = own;
        }

        /** the file a page asks for, or null when this version has none. config.js is always the APK's. */
        InputStream open(String path) throws IOException {
            if (path.equals("config.js")) return apk.open(path);
            FileList.Entry e = list.files.get(path);
            if (e == null) return null;
            File kept = blob(e.hash);
            return !own && kept.isFile() ? new FileInputStream(kept) : apk.open(inApk.get(e.hash));
        }
    }

    static final int STARTS = 3;   // typed gap: hand-set. A start the person closed early looks like one that failed, so one is not enough

    private static final int OPENS_WITHIN_S = 45;   // typed gap: hand-set, in seconds on screen. On a busy emulator a start took 13
    private static final int AHEAD = 100_000;   // typed gap: hand-set, in commits. A site that once claimed more would shut out every later version, and every later APK
    private static final long ROOM = 100L * 1024 * 1024;   // typed gap: hand-set. Left free for what the person keeps
    private static final long DAY_MS = 24L * 60 * 60 * 1000, PAUSE_MS = 30 * 60 * 1000;   // typed gap: hand-set

    final FileList apkList;
    LongSupplier free;
    private final File dir;
    private final Apk apk;
    private final Map<String, String> inApk = new HashMap<>();   // by hash, the path of a file the APK has
    private final Properties state = new Properties();

    Copies(File dir, FileList apkList, Apk apk) {
        this.dir = dir;
        this.apkList = apkList;
        this.apk = apk;
        for (Map.Entry<String, FileList.Entry> f : apkList.files.entrySet()) inApk.put(f.getValue().hash, f.getKey());
        new File(dir, "files").mkdirs();
        free = dir::getUsableSpace;
        try (InputStream in = new FileInputStream(new File(dir, "state"))) {
            state.load(in);
        } catch (IOException | IllegalArgumentException e) {
            state.clear();   // none yet, or unreadable: the APK's own pages open
        }
    }

    private String get(String key) { return state.getProperty(key, ""); }

    /** 0 for one that is missing or is no number */
    private long number(String key) {
        try {
            return Long.parseLong(get(key));
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private void set(String key, String value) {
        if (value == null || value.isEmpty()) state.remove(key);
        else state.setProperty(key, value);
    }

    /** false when there is no room: what was there stays, and it is a whole earlier state */
    private boolean save() {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            state.store(out, null);
            write(new File(dir, "state"), out.toByteArray());
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private void write(File to, byte[] bytes) throws IOException {
        File tmp = new File(dir, to.getName() + ".new");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(bytes);
            out.getFD().sync();
        }
        Files.move(tmp.toPath(), to.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    }

    private File blob(String hash) { return new File(new File(dir, "files"), hash); }

    private File listFile(String sha) { return new File(dir, sha + ".txt"); }

    /** nothing to fetch for this one: the APK has it, or it is kept at its full size (its hash was checked when it came) */
    synchronized boolean has(FileList.Entry e) {
        File kept = blob(e.hash);
        return kept.isFile() ? kept.length() == e.size : inApk.containsKey(e.hash);
    }

    private boolean newer(FileList list) { return list.n > apkList.n && list.n - (long) apkList.n <= AHEAD; }

    /** a kept version, or null unless it is whole and newer than the APK's own pages */
    private FileList whole(String sha) {
        if (!FileList.isHex(sha, 40)) return null;
        try {
            FileList list = FileList.parse(Files.readAllBytes(listFile(sha).toPath()));
            if (!list.sha.equals(sha) || !newer(list)) return null;
            for (FileList.Entry e : list.files.values()) if (!has(e)) return null;
            return list;
        } catch (IOException e) {
            return null;
        }
    }

    /** what to show from here on: called when a page is about to be loaded afresh, never under one that is open */
    synchronized Shown start() {
        FileList next = whole(get("next")), current = whole(get("current"));
        FileList opened = onTrial() ? whole(get("previous")) : current;   // the last that is known to open
        if (next != null && (current == null || next.n > current.n)) {
            set("previous", opened == null ? "" : opened.sha);
            set("current", next.sha);
            set("trying", "1");
            set("crashes", "");
            current = next;
        } else if (current == null) {
            set("current", "");
            set("trying", "");
        } else if (onTrial()) {
            long starts = number("trying") + 1;
            if (starts > STARTS || starts < 2) return back();
            set("trying", String.valueOf(starts));
        }
        String later = get("next");
        set("next", "");
        if (!save() && onTrial()) {   // a trial that cannot be counted could go on for ever: not begun
            set("next", later);
            set("current", opened == null ? "" : opened.sha);
            set("trying", "");
            current = opened;
        }
        return current == null ? new Shown(apkList, true) : new Shown(current, false);
    }

    synchronized boolean onTrial() { return !get("trying").isEmpty(); }

    synchronized boolean hasNext() { return !get("next").isEmpty(); }

    /** how long this phone's Foldbase may take to open, in seconds: longer if it is a big one that took long before */
    synchronized int opensWithin() { return (int) Math.max(OPENS_WITHIN_S, Math.min(600, 3 * number("took"))); }   // typed gap: hand-set

    synchronized void opened() { opened(0); }

    /** the page said that it opened, after so many seconds */
    synchronized void opened(int seconds) {
        boolean slow = seconds * 3 > OPENS_WITHIN_S && seconds > number("took");
        if (!onTrial() && !slow) return;
        if (slow) set("took", String.valueOf(seconds));
        set("trying", "");
        save();
    }

    /** the page came as far as asking the person for something: leaving there is not a start that failed */
    synchronized void asks() {
        if (!onTrial() || number("trying") == 1) return;
        set("trying", "1");
        save();
    }

    /** the page ended the web view after it had opened. True if that is this version's doing, by its number within a day: the one before is next. */
    synchronized boolean crashed(long now) {
        if (whole(get("current")) == null) return false;
        String[] was = get("crashes").split(" ");
        long first = now;
        int n = 1;
        try {
            if (was.length == 2 && now - Long.parseLong(was[1]) >= 0 && now - Long.parseLong(was[1]) < DAY_MS) {
                first = Long.parseLong(was[1]);
                n = Integer.parseInt(was[0]) + 1;
            }
        } catch (NumberFormatException e) {
            // counted from now
        }
        if (n >= STARTS) {
            back();
            return true;
        }
        set("crashes", n + " " + first);
        save();
        return false;
    }

    /** the page did not open: show what was there before, and leave that version alone */
    synchronized Shown back() {
        set("bad", get("current"));
        FileList previous = whole(get("previous"));
        set("current", previous == null ? "" : previous.sha);
        set("previous", "");
        set("trying", "");
        set("crashes", "");
        save();
        return previous == null ? new Shown(apkList, true) : new Shown(previous, false);
    }

    /** whether that version is worth fetching: not held already, not one that failed, and newer than all that is here */
    synchronized boolean wants(FileList list) {
        if (!wants(list.sha) || !newer(list)) return false;
        FileList current = whole(get("current")), next = whole(get("next"));
        return (current == null || list.n > current.n) && (next == null || list.n > next.n);
    }

    synchronized boolean wants(String sha) {
        return !sha.equals(apkList.sha) && !sha.equals(get("bad")) && !(sha.equals(get("current")) && whole(sha) != null) && !(sha.equals(get("next")) && whole(sha) != null);
    }

    /** keep one file under its hash, if these are its bytes; anything else is refused and leaves nothing */
    void keep(FileList.Entry e, InputStream in) throws IOException {
        File tmp = new File(dir, "incoming");
        try {
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            long n = 0;
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] some = new byte[64 * 1024];
                for (int got; (got = in.read(some)) >= 0; ) {
                    n += got;
                    if (n > e.size) break;
                    sha.update(some, 0, got);
                    out.write(some, 0, got);
                }
                out.getFD().sync();
            }
            if (n != e.size || !Finder.hex(sha.digest()).equals(e.hash)) throw new IOException("not the file the list names");
            Files.move(tmp.toPath(), blob(e.hash).toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (NoSuchAlgorithmException x) {
            throw new IOException(x);
        } finally {
            tmp.delete();
        }
    }

    /** is there room for so much more? What only versions that never became whole had is cleared away first. */
    synchronized boolean room(FileList coming, long bytes) {
        clear(coming);
        return free.getAsLong() - bytes >= ROOM;
    }

    /** a version that could not be fetched is not tried again at once, and less and less often: else one bad file would be fetched all day */
    synchronized void failed(String sha, long now) {
        String[] was = get("again").split(" ");
        int n = 1;
        try {
            if (was.length == 3 && was[0].equals(sha)) n = Math.min(10, Integer.parseInt(was[1]) + 1);
        } catch (NumberFormatException e) {
            // counted from here
        }
        set("again", sha + " " + n + " " + (now + pause(n)));
        save();
    }

    /** half an hour, an hour, two... a day */
    static long pause(int times) { return Math.min(DAY_MS, PAUSE_MS << Math.max(0, Math.min(times, 10) - 1)); }

    synchronized boolean resting(String sha, long now) {
        String[] was = get("again").split(" ");
        try {
            long until = was.length == 3 && was[0].equals(sha) ? Long.parseLong(was[2]) : 0;
            return now < until && until - now <= DAY_MS;   // a clock that was set back does not make it longer
        } catch (NumberFormatException e) {
            return false;
        }
    }

    /** every file of this version is here: it is shown from the next start. What no version uses any more is deleted. */
    synchronized void ready(byte[] listBytes, FileList list) throws IOException {
        write(listFile(list.sha), listBytes);
        if (whole(list.sha) == null) throw new IOException("not whole");
        set("next", list.sha);
        set("waiting", "");
        set("again", "");
        if (!save()) throw new IOException("no room");
        clear(null);
    }

    private void clear(FileList coming) {
        Set<String> hashes = new HashSet<>(), lists = new HashSet<>();
        for (String which : new String[] { "current", "previous", "next" }) {
            FileList kept = whole(get(which));
            if (kept == null) continue;
            lists.add(listFile(kept.sha).getName());
            for (FileList.Entry e : kept.files.values()) hashes.add(e.hash);
        }
        if (coming != null) for (FileList.Entry e : coming.files.values()) hashes.add(e.hash);
        File[] blobs = new File(dir, "files").listFiles(), others = dir.listFiles();
        if (blobs != null) for (File f : blobs) if (!hashes.contains(f.getName())) f.delete();
        if (others != null) for (File f : others) if (f.getName().endsWith(".txt") && !lists.contains(f.getName())) f.delete();
    }

    /** since when a newer version has waited for a connection that is not metered (now, if it had not) */
    synchronized long waitingSince(long now) {
        long since = number("waiting");
        if (since > 0 && since <= now) return since;
        set("waiting", String.valueOf(now));
        save();
        return now;
    }
}
