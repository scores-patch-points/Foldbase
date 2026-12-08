package app.foldbase;

import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * One message on a byte stream: its length in 4 bytes, big end first, then that many bytes. The same shape app/tcp.mjs puts on a TCP socket.
 * Nothing here is Android's, so it is tested on any JVM.
 */
final class Frames {
    static final int MAX = 16 * 1024 * 1024;   // typed gap: the largest message taken (the Reticulum bridge refuses over the same size)

    interface Tick { void moved(); }

    static void write(OutputStream out, byte[] body, int chunk, Tick tick) throws IOException {
        if (body.length > MAX) throw new IOException("message too large: " + body.length);
        int n = body.length;
        out.write(new byte[] { (byte) (n >>> 24), (byte) (n >>> 16), (byte) (n >>> 8), (byte) n });
        for (int at = 0; at < n; at += chunk) {
            out.write(body, at, Math.min(chunk, n - at));
            tick.moved();
        }
        out.flush();
    }

    /** the next message, or null when the stream ended between messages; a stream that ends inside one is an error */
    static byte[] read(InputStream in, Tick tick) throws IOException {
        byte[] head = new byte[4];
        if (!fill(in, head, tick)) return null;
        int n = (head[0] & 255) << 24 | (head[1] & 255) << 16 | (head[2] & 255) << 8 | (head[3] & 255);
        if (n < 0 || n > MAX) throw new IOException("not a message length: " + n);
        byte[] body = new byte[n];
        if (n > 0 && !fill(in, body, tick)) throw new EOFException("the stream ended inside a message");
        return body;
    }

    /** false when the stream had already ended */
    private static boolean fill(InputStream in, byte[] into, Tick tick) throws IOException {
        for (int at = 0; at < into.length; ) {
            int got = in.read(into, at, into.length - at);
            if (got < 0) {
                if (at == 0) return false;
                throw new EOFException("the stream ended inside a message");
            }
            at += got;
            tick.moved();
        }
        return true;
    }
}
