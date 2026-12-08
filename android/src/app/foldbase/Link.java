package app.foldbase;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicBoolean;

/** One connection to one phone, as messages of text both ways. Over a Bluetooth socket on a phone; over anything with two streams in a test. */
final class Link {
    interface Events {
        void text(Link link, String text);
        /** bytes are moving, though no message is whole yet: said at most once a second */
        void moved(Link link);
        /** said exactly once, however the link ends */
        void gone(Link link);
    }

    private static final int CHUNK = 4096;
    private static final long TICK_MS = 1000;

    final int id;
    private final InputStream in;
    private final OutputStream out;
    private final Closeable under;
    private final Events events;
    private final LinkedBlockingQueue<byte[]> queue = new LinkedBlockingQueue<>();
    private final AtomicBoolean closed = new AtomicBoolean();
    private Thread writer;
    private volatile long ticked;

    Link(int id, InputStream in, OutputStream out, Closeable under, Events events) {
        this.id = id;
        this.in = in;
        this.out = out;
        this.under = under;
        this.events = events;
    }

    void start() {
        Thread reader = new Thread(this::reading, "link-" + id + "-in");
        writer = new Thread(this::writing, "link-" + id + "-out");
        reader.setDaemon(true);
        writer.setDaemon(true);
        reader.start();
        writer.start();
    }

    /** never blocks: a writer thread takes the messages in order */
    void send(String text) {
        if (!closed.get()) queue.add(text.getBytes(StandardCharsets.UTF_8));
    }

    void close() {
        if (!closed.compareAndSet(false, true)) return;
        if (writer != null) writer.interrupt();
        try {
            under.close();
        } catch (IOException e) {
            // closing is all there was left to do
        }
        events.gone(this);
    }

    private void reading() {
        try {
            byte[] body;
            while (!closed.get() && (body = Frames.read(in, this::tick)) != null) events.text(this, new String(body, StandardCharsets.UTF_8));
        } catch (IOException e) {
            // the other phone left, or sent something that is not a message
        } finally {
            close();
        }
    }

    private void writing() {
        try {
            while (!closed.get()) Frames.write(out, queue.take(), CHUNK, this::tick);
        } catch (IOException | InterruptedException e) {
            // ditto
        } finally {
            close();
        }
    }

    private void tick() {
        long now = System.nanoTime() / 1_000_000;
        if (now - ticked < TICK_MS) return;
        ticked = now;
        events.moved(this);
    }
}
