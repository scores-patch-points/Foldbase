package app.foldbase;

import java.util.Locale;
import java.util.regex.Pattern;

/** The app's pages as the web view sees them: files on the phone, under an address that is nobody's server. */
final class Site {
    /** the name Google sets aside for exactly this: it resolves to no machine. HTTPS, so the page may use the browser's cryptography. */
    static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST;
    static final String HOME = ORIGIN + "/index.html";

    private static final Pattern LINK = Pattern.compile("join=eodb-join:[123]:[A-Za-z0-9_-]+|pjoin=[A-Za-z0-9_-]+|i=[A-Za-z0-9_-]{40,1200}");   // regex-ok: link format

    /**
     * the file of the app a path names, or null for nothing. No service worker: it exists to open the web app without a network, and the files are already here.
     */
    static String asset(String path) {
        if (path == null || !path.startsWith("/")) return null;
        if (path.equals("/")) path = "/index.html";
        for (String part : path.substring(1).split("/", -1)) {
            if (part.isEmpty() || part.equals(".") || part.equals("..") || part.contains("\\")) return null;
        }
        return path.equals("/sw.js") ? null : path.substring(1);
    }

    static String mime(String asset) {
        String ext = asset.substring(asset.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        switch (ext) {
            case "html": return "text/html";
            case "js":
            case "mjs": return "text/javascript";   // a module runs only when it is served as script
            case "css": return "text/css";
            case "json": return "application/json";
            case "webmanifest": return "application/manifest+json";
            case "wasm": return "application/wasm";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "jpg":
            case "jpeg": return "image/jpeg";
            case "ico": return "image/x-icon";
            case "woff2": return "font/woff2";
            case "txt":
            case "md": return "text/plain";
            default: return "application/octet-stream";
        }
    }

    private static final Pattern GOOGLE = Pattern.compile("google=1(&(state|code|error)=[A-Za-z0-9_.~%+*-]{1,2000}){1,3}");   // regex-ok: link format

    /** a Google sign-in coming back (google-callback.html), given the part after #; null for anything else. Only these characters, so it can be handed to the page. */
    static String googleAnswer(String fragment) {
        return fragment != null && GOOGLE.matcher(fragment).matches() ? fragment : null;
    }

    /** the two addresses a code from another phone comes as */
    static boolean isLink(String scheme, String host, String path) {
        return "foldbase".equals(scheme) && "link".equals(host) || "https".equals(scheme) && "foldbase.org".equals(host) && "/link.html".equals(path);
    }

    /** the page to open for a foldbase://link#... address, given the part after #; null unless it is a link to join a space, or an invite from a person (i=, pairs.mjs) */
    static String linkPage(String fragment) {
        return fragment != null && LINK.matcher(fragment).matches() ? HOME + "#" + fragment : null;
    }
}
