package app.foldbase;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;

/**
 * One phone's shell with TCP on this machine in place of Bluetooth, for shell.test.mjs: the real Bridge, Link and greeting; the page is whatever is on
 * stdin and stdout, one frame per message.
 *
 *   FakePhone listen [port]   prints "PORT n" on stderr once it listens
 *   FakePhone dial <port>     keeps trying until it gets through, and again after a link ends
 */
public final class FakePhone implements Bridge.Radio {
    private final Bridge bridge = new Bridge(this);
    private final int dialTo;
    private int listenOn;
    private volatile boolean refused;
    private final byte[] me = new byte[Finder.ID_BYTES];
    private ServerSocket server;
    private boolean started;

    private FakePhone(int dialTo) {
        this.dialTo = dialTo;
        new SecureRandom().nextBytes(me);
    }

    public static void main(String[] args) throws IOException {
        FakePhone phone = new FakePhone(args[0].equals("dial") ? Integer.parseInt(args[1]) : 0);
        if (args[0].equals("listen") && args.length > 1) phone.listenOn = Integer.parseInt(args[1]);
        OutputStream out = System.out;
        phone.bridge.page(text -> {
            synchronized (out) {
                try {
                    Frames.write(out, text.getBytes(StandardCharsets.UTF_8), 4096, () -> { });
                } catch (IOException e) {
                    System.exit(0);
                }
            }
        });
        byte[] message;
        while ((message = Frames.read(System.in, () -> { })) != null) phone.bridge.fromPage(new String(message, StandardCharsets.UTF_8));
        System.exit(0);
    }

    @Override
    public synchronized void start() {
        if (started) return;
        started = true;
        try {
            if (dialTo == 0) listen();
            else new Thread(this::dial).start();
            bridge.state("on");
        } catch (IOException e) {
            bridge.state("failed");
        }
    }

    private void listen() throws IOException {
        server = new ServerSocket(listenOn, 4, InetAddress.getLoopbackAddress());
        System.err.println("PORT " + server.getLocalPort());
        Thread accepting = new Thread(() -> {
            while (true) {
                try {
                    Socket s = server.accept();
                    String tag = Finder.readWho(s.getInputStream());
                    bridge.connected(s.getInputStream(), s.getOutputStream(), s, tag);
                } catch (IOException e) {
                    return;
                }
            }
        });
        accepting.setDaemon(true);
        accepting.start();
    }

    private void dial() {
        while (!refused) {
            try {
                Socket s = new Socket(InetAddress.getLoopbackAddress(), dialTo);
                Finder.sayWho(s.getOutputStream(), me);
                bridge.connected(s.getInputStream(), s.getOutputStream(), s, "listener");
                return;
            } catch (IOException e) {
                pause();
            }
        }
    }

    private static void pause() {
        try {
            Thread.sleep(300);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    @Override public void stop() { }
    @Override public void ask() { }
    @Override public void refused(String tag) { refused = true; System.err.println("REFUSED"); }

    @Override
    public void closed(String tag) {
        System.err.println("CLOSED");
        if (dialTo != 0 && !refused) {
            new Thread(() -> {
                pause();
                dial();
            }).start();
        }
    }
    @Override public void count(int links) { }
}
