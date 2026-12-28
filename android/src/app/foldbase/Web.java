package app.foldbase;

import java.io.UnsupportedEncodingException;
import java.net.URLDecoder;
import java.util.Locale;

/** The parts of the browser's rules that are not Android's (ShellTests.java). */
final class Web {
    /** may a page of the web be sent here? http and https only, and never the address the app's own pages are served under */
    static boolean allowed(String url) {
        if (url == null) return false;
        String low = url.toLowerCase(Locale.ROOT);
        if (low.equals("about:blank")) return true;
        if (!low.startsWith("https://") && !low.startsWith("http://")) return false;
        return !ours(host(url));
    }

    /** the name the app's own pages are served under: a page of the web is never given an answer for it */
    static boolean ours(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        while (h.endsWith(".")) h = h.substring(0, h.length() - 1);
        return h.equals(Site.HOST);
    }

    static String host(String url) {
        int from = url.indexOf("://");
        if (from < 0) return null;
        from += 3;
        int to = from;
        while (to < url.length() && "/?#\\".indexOf(url.charAt(to)) < 0) to++;
        String at = url.substring(from, to);
        at = at.substring(at.lastIndexOf('@') + 1);
        int colon = at.lastIndexOf(':');
        if (colon > at.lastIndexOf(']')) at = at.substring(0, colon);
        try {
            return at.indexOf('%') < 0 ? at : URLDecoder.decode(at, "UTF-8");   // a web view reads %2E in a name as the dot it stands for
        } catch (IllegalArgumentException | UnsupportedEncodingException e) {
            return at;
        }
    }

    /** a name a page chose, made safe to save under: no folders, no control or reserved characters, not hidden, not too long; "download" where nothing is left */
    static String fileName(String name) {
        String n = name == null ? "" : name;
        n = n.substring(Math.max(n.lastIndexOf('/'), n.lastIndexOf('\\')) + 1);
        StringBuilder out = new StringBuilder();
        n.codePoints().forEach(c -> {
            int type = Character.getType(c);
            if (!Character.isISOControl(c) && type != Character.FORMAT && ":*?\"<>|".indexOf(c) < 0) out.appendCodePoint(c);
        });
        n = out.toString().trim();
        while (n.startsWith(".")) n = n.substring(1);
        if (n.length() > 120) {
            int dot = n.lastIndexOf('.');
            String end = dot > 0 && n.length() - dot <= 12 ? n.substring(dot) : "";
            n = n.substring(0, 120 - end.length()) + end;
        }
        return n.isEmpty() ? "download" : n;
    }
}
