package app.foldbase;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

/**
 * Between the page (app/nearby.mjs, which names these messages) and the links. The page is a place to send strings; the radio is whatever finds phones and
 * hands their streams to connected(). Nothing here reads what is carried.
 */
final class Bridge implements Link.Events {
    interface Radio {
        void start();
        void stop();
        /** ask the person for what is missing */
        void ask();
        /** the page found that the phone with this tag does not hold the space: leave it be a while */
        void refused(String tag);
        /** a link to the phone with this tag ended */
        void closed(String tag);
        /** how many links are open now */
        void count(int links);
    }

    private final Radio radio;
    private final Map<Integer, Link> links = new ConcurrentHashMap<>();
    private final Map<Integer, String> tags = new ConcurrentHashMap<>();
    private final AtomicInteger next = new AtomicInteger(1);
    private volatile Consumer<String> page;
    private volatile boolean wanted;
    private volatile String radioState = "stopped";

    Bridge(Radio radio) {
        this.radio = radio;
    }

    /** a page was loaded, or (null) the one that was there is going. Links belong to the page that was told of them, so they end with it. */
    void page(Consumer<String> to) {
        page = null;
        wanted = false;
        closeAll();
        radio.stop();
        page = to;
        tell("radio " + radioState);
    }

    void fromPage(String message) {
        if (message == null) return;
        int nl = message.indexOf('\n');
        String[] head = (nl < 0 ? message : message.substring(0, nl)).split(" ");
        Link link = head.length > 1 ? links.get(number(head[1])) : null;
        switch (head[0]) {
            case "start":
                wanted = true;
                radio.start();
                break;
            case "stop":
                wanted = false;
                closeAll();
                radio.stop();
                break;
            case "ask":
                radio.ask();
                break;
            case "send":
                if (link != null && nl >= 0) link.send(message.substring(nl + 1));
                break;
            case "drop":
                if (link != null) link.close();
                break;
            case "refuse":
                if (link != null) {
                    String tag = tags.get(link.id);
                    if (tag != null) radio.refused(tag);
                    link.close();
                }
                break;
            default:
        }
    }

    /** the radio has a connection. `tag` is what the other phone calls itself on the air. Refused, and closed, unless the page asked for the radio. */
    boolean connected(InputStream in, OutputStream out, Closeable under, String tag) {
        if (!wanted || page == null) {
            try {
                under.close();
            } catch (IOException e) {
                // nothing to do
            }
            if (tag != null) radio.closed(tag);
            return false;
        }
        Link link = new Link(next.getAndIncrement(), in, out, under, this);
        links.put(link.id, link);
        if (tag != null) tags.put(link.id, tag);
        tell("open " + link.id);   // before it starts: the page hears of a link before anything on it
        link.start();
        radio.count(links.size());
        return true;
    }

    void state(String word) {
        radioState = word;
        tell("radio " + word);
    }

    void closeAll() {
        for (Link link : links.values()) link.close();
    }

    @Override
    public void text(Link link, String text) {
        tell("data " + link.id + "\n" + text);
    }

    @Override
    public void moved(Link link) {
        tell("busy " + link.id);
    }

    @Override
    public void gone(Link link) {
        if (links.remove(link.id) == null) return;
        String tag = tags.remove(link.id);
        tell("gone " + link.id);
        if (tag != null) radio.closed(tag);
        radio.count(links.size());
    }

    private void tell(String message) {
        Consumer<String> to = page;
        if (to != null) to.accept(message);
    }

    private static int number(String s) {
        try {
            return Integer.parseInt(s);
        } catch (NumberFormatException e) {
            return -1;
        }
    }
}
