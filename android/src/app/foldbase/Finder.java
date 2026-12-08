package app.foldbase;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;

/**
 * What a phone says about itself on the air, and which phones this one connects to. A phone says only where it listens and a number made up afresh each
 * time the radio starts: nothing about the person, the space or the phone, and nothing that is the same tomorrow.
 *
 * Both phones are looking, so one rule says which of them connects: the one with the smaller number. If it does not (it may not be able to see the other),
 * the other does after a while.
 */
final class Finder {
    static final int ID_BYTES = 6;
    private static final int VERSION = 1;
    // typed gaps: hand-set times, in milliseconds
    static final long PATIENCE = 12_000;         // how long the larger number waits to be connected to
    static final long RETRY = 2_000;             // after a failure, doubled each time
    static final long RETRY_MOST = 60_000;
    static final long REFUSED = 5 * 60_000;      // a phone that does not hold this space

    static final class Seen {
        final int psm;
        final byte[] id;
        final String tag;

        Seen(int psm, byte[] id) {
            this.psm = psm;
            this.id = id;
            this.tag = hex(id);
        }
    }

    /** version, the L2CAP port listened on, this radio session's number: 9 bytes, which is what an advertisement has room for */
    static byte[] advert(int psm, byte[] id) {
        byte[] out = new byte[3 + ID_BYTES];
        out[0] = VERSION;
        out[1] = (byte) (psm >>> 8);
        out[2] = (byte) psm;
        System.arraycopy(id, 0, out, 3, ID_BYTES);
        return out;
    }

    static Seen parse(byte[] data) {
        if (data == null || data.length != 3 + ID_BYTES || data[0] != VERSION) return null;
        int psm = (data[1] & 255) << 8 | (data[2] & 255);
        return psm == 0 ? null : new Seen(psm, Arrays.copyOfRange(data, 3, data.length));
    }

    /** the first bytes on a connection: the number of the phone that made it, so the phone that took it knows it is connected to that one */
    static void sayWho(OutputStream out, byte[] id) throws IOException {
        out.write(id, 0, ID_BYTES);
        out.flush();
    }

    static String readWho(InputStream in) throws IOException {
        byte[] id = new byte[ID_BYTES];
        new DataInputStream(in).readFully(id);
        return hex(id);
    }

    private final byte[] me;
    private boolean seenByOthers = true;
    private final Map<String, Long> first = new HashMap<>(), notBefore = new HashMap<>();
    private final Map<String, Integer> failures = new HashMap<>(), open = new HashMap<>();

    Finder(byte[] me) {
        this.me = me;
    }

    /** this phone cannot advertise, so no other can find it: it does all the connecting */
    synchronized void cannotBeSeen() {
        seenByOthers = false;
    }

    /** whether to connect to a phone just seen; if so, it counts as being connected to until connected(), failed() or closed() says otherwise */
    synchronized boolean dial(Seen other, long now) {
        if (Arrays.equals(other.id, me) || open.containsKey(other.tag)) return false;
        Long wait = notBefore.get(other.tag);
        if (wait != null && now < wait) return false;
        Long since = first.get(other.tag);
        if (since == null) first.put(other.tag, since = now);
        if (seenByOthers && !mineComesFirst(other.id) && now - since < PATIENCE) return false;
        open.put(other.tag, 1);
        return true;
    }

    /** a connection with this phone is open (one made to us counts: we then do not make another) */
    synchronized void connected(String tag) {
        open.put(tag, 1);
        failures.remove(tag);
        notBefore.remove(tag);
    }

    synchronized void failed(String tag, long now) {
        open.remove(tag);
        int n = failures.merge(tag, 1, Integer::sum);
        notBefore.put(tag, now + Math.min(RETRY_MOST, RETRY << Math.min(n - 1, 10)));
    }

    synchronized void refused(String tag, long now) {
        notBefore.put(tag, now + REFUSED);
    }

    synchronized void closed(String tag, long now) {
        open.remove(tag);
        first.remove(tag);
        Long wait = notBefore.get(tag);
        if (wait == null || wait < now + RETRY) notBefore.put(tag, now + RETRY);
    }

    private boolean mineComesFirst(byte[] other) {
        for (int i = 0; i < ID_BYTES; i++) if (me[i] != other[i]) return (me[i] & 255) < (other[i] & 255);
        return false;
    }

    static String hex(byte[] bytes) {
        StringBuilder s = new StringBuilder();
        for (byte b : bytes) s.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        return s.toString();
    }
}
