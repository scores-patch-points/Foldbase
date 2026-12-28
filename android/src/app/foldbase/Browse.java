package app.foldbase;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.BiPredicate;
import java.util.function.Consumer;

/**
 * The Browser's pages: one web view for each tab, laid over the place the app's page leaves for it. The app's page draws the tabs and the address bar and says
 * what to do, over a message port of its own (app/browser-host-android.mjs names the messages).
 *
 * <p>A web view here is given nothing of the app: no message port, no script interface, no files, and no answer for the address the app's pages are served under.
 * It goes to sites directly, so a site sees this phone. Cookies are kept, so a sign-in lasts.
 */
final class Browse {
    private final Activity activity;
    private final FrameLayout root;
    private final BiPredicate<ValueCallback<Uri[]>, WebChromeClient.FileChooserParams> chooser;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, Tab> tabs = new LinkedHashMap<>();
    private final Map<String, Long> loading = new HashMap<>();
    private Consumer<String> page;
    private String shown;
    private int x, y, w, h, made;
    private boolean visible, third, keep = true;
    private View full;
    private WebChromeClient.CustomViewCallback fullDone;

    private static final class Tab {
        WebView view;
        String url = "";
        boolean failed;
    }

    Browse(Activity activity, FrameLayout root, BiPredicate<ValueCallback<Uri[]>, WebChromeClient.FileChooserParams> chooser) {
        this.activity = activity;
        this.root = root;
        this.chooser = chooser;
        if (!activity.getSharedPreferences("browser", Context.MODE_PRIVATE).getBoolean("keep", true)) forgetCookies();
    }

    /** the app's page that was told of the tabs is going (null), or a new one is there */
    void page(Consumer<String> to) {
        if (to == null) closeAll();
        page = to;
    }

    void fromPage(String message) {
        try {
            JSONObject m = new JSONObject(message);
            String id = m.optString("id");
            Tab t = tabs.get(id);
            switch (m.optString("c")) {
                case "open":
                    if (t == null) {
                        t = add(id);
                        go(id, t, m.optString("url"));
                    }
                    break;
                case "close":
                    close(id);
                    break;
                case "closeAll":
                    closeAll();
                    if (!keep) forgetCookies();
                    break;
                case "show":
                    shown = m.isNull("id") ? null : id;
                    place();
                    break;
                case "bounds": {
                    double r = m.optDouble("dpr", 1);
                    x = (int) Math.round(m.optDouble("x") * r);
                    y = (int) Math.round(m.optDouble("y") * r);
                    w = (int) Math.round(m.optDouble("w") * r);
                    h = (int) Math.round(m.optDouble("h") * r);
                    visible = m.optBoolean("visible");
                    place();
                    break;
                }
                case "nav":
                    if (t != null) go(id, t, m.optString("url"));
                    break;
                case "act":
                    if (t != null) act(id, t, m.optString("what"));
                    break;
                case "find":
                    if (t != null && t.view != null) {
                        if (m.optBoolean("next")) t.view.findNext(m.optBoolean("forward", true));
                        else t.view.findAllAsync(m.optString("text"));
                    }
                    break;
                case "findStop":
                    if (t != null && t.view != null) t.view.clearMatches();
                    break;
                case "configure":
                    keep = m.optBoolean("keep", true);
                    third = m.optBoolean("thirdPartyCookies", false);
                    activity.getSharedPreferences("browser", Context.MODE_PRIVATE).edit().putBoolean("keep", keep).apply();
                    for (Tab each : tabs.values()) if (each.view != null) CookieManager.getInstance().setAcceptThirdPartyCookies(each.view, third);
                    break;
                case "clear":   // cookies and cache only. Never WebStorage as a whole: what the app keeps is in it
                    forgetCookies();
                    for (Tab each : tabs.values()) if (each.view != null) each.view.clearCache(true);
                    break;
                case "external":
                    if (t != null && Web.allowed(t.url)) other(Uri.parse(t.url));
                    break;
                case "download":
                    download(m.optString("item"), m.optString("what"));
                    break;
                default:
            }
        } catch (JSONException e) {
            // not one of ours
        }
    }

    /** Back: the page leaves full screen, or the tab on the screen goes back. False: there is nothing here to go back to */
    boolean back() {
        if (full != null) {
            leaveFull();
            return true;
        }
        Tab t = shown == null ? null : tabs.get(shown);
        if (t == null || t.view == null || t.view.getVisibility() != View.VISIBLE || !t.view.canGoBack()) return false;
        t.view.goBack();
        return true;
    }

    /** is any tab here? Every web view of an app may share one renderer, so what ends it may be a page of the web */
    boolean any() {
        return !tabs.isEmpty();
    }

    void closeAll() {
        leaveFull();
        for (String id : tabs.keySet().toArray(new String[0])) close(id);
        loading.clear();
        shown = null;
        visible = false;
    }

    private void forgetCookies() {
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
    }

    private void close(String id) {
        Tab t = tabs.remove(id);
        if (t != null) destroy(t);
    }

    private void destroy(Tab t) {
        if (t.view == null) return;
        root.removeView(t.view);
        t.view.destroy();
        t.view = null;
    }

    private void place() {
        for (Map.Entry<String, Tab> e : tabs.entrySet()) {
            WebView view = e.getValue().view;
            if (view == null) continue;
            boolean on = visible && w > 0 && h > 0 && e.getKey().equals(shown) && !e.getValue().url.isEmpty();
            if (on) {
                FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(w, h);
                at.leftMargin = x;
                at.topMargin = y;
                view.setLayoutParams(at);
            }
            view.setVisibility(on ? View.VISIBLE : View.GONE);
        }
    }

    private void go(String id, Tab t, String url) {
        if (url.isEmpty()) return;
        if (!Web.allowed(url)) {
            fail(id, t, "That address is not opened here.");
            return;
        }
        if (t.view == null) t.view = view(id, t);
        t.url = url;
        t.failed = false;
        t.view.loadUrl(url);
        place();
    }

    private void act(String id, Tab t, String what) {
        if (t.view == null) {
            if (what.startsWith("reload") || what.equals("hardReload")) go(id, t, t.url);
            return;
        }
        switch (what) {
            case "back":
                t.view.goBack();
                break;
            case "forward":
                t.view.goForward();
                break;
            case "hardReload":
                t.view.clearCache(false);
                t.view.reload();
                break;
            case "reload":
                t.view.reload();
                break;
            case "stop":
                t.view.stopLoading();
                break;
            default:
        }
    }

    private Tab add(String id) {
        Tab t = new Tab();
        tabs.put(id, t);
        t.view = view(id, t);
        return t;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView view(String id, Tab t) {
        WebView view = new WebView(activity);
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setSupportMultipleWindows(true);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, third);
        view.setVisibility(View.GONE);
        view.setWebViewClient(new Pages(id, t));
        view.setWebChromeClient(new Chrome(id, t));
        view.setDownloadListener((url, agent, disposition, mime, length) -> fetch(view, url, agent, disposition, mime));
        view.setFindListener((active, matches, done) -> say(object("t", "found", "id", id, "active", matches == 0 ? 0 : active + 1, "matches", matches)));
        root.addView(view, new FrameLayout.LayoutParams(0, 0));
        return view;
    }

    private static JSONObject object(Object... pairs) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i + 1 < pairs.length; i += 2) o.put((String) pairs[i], pairs[i + 1] == null ? JSONObject.NULL : pairs[i + 1]);
        } catch (JSONException e) {
            throw new IllegalArgumentException(e);
        }
        return o;
    }

    private void say(JSONObject o) {
        if (page != null) page.accept(o.toString());
    }

    private void patch(String id, Object... pairs) {
        say(object("t", "tab", "id", id, "patch", object(pairs)));
    }

    private void fail(String id, Tab t, String why) {
        t.failed = true;
        patch(id, "loading", false, "error", why);
    }

    private final class Pages extends WebViewClient {
        private final String id;
        private final Tab tab;

        Pages(String id, Tab tab) {
            this.id = id;
            this.tab = tab;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if (!Web.ours(request.getUrl().getHost())) return null;
            return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            String scheme = u.getScheme();
            if (Web.allowed(u.toString()) || "blob".equals(scheme) || "data".equals(scheme) && !request.isForMainFrame()) return false;
            // another app is opened only for something the person pressed, and only for these: never foldbase:, which adds things to the app
            if (request.hasGesture() && ("mailto".equals(scheme) || "tel".equals(scheme) || "sms".equals(scheme) || "geo".equals(scheme))) other(u);
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap icon) {
            tab.url = url;
            tab.failed = false;
            patch(id, "url", url, "loading", true, "error", null, "canBack", view.canGoBack(), "canForward", view.canGoForward());
            place();
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            tab.url = url;
            patch(id, "url", url, "canBack", view.canGoBack(), "canForward", view.canGoForward());
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            // so that a file a page makes keeps the name the page gave it
            view.evaluateJavascript("(function(){var w=window;if(w.__fbNames)return;w.__fbNames={};document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[download]');if(a)w.__fbNames[a.href]=a.download},true);"
                    + "var c=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download)w.__fbNames[this.href]=this.download;return c.apply(this,arguments)}})()", null);
            patch(id, "loading", false, "title", String.valueOf(view.getTitle()), "canBack", view.canGoBack(), "canForward", view.canGoForward());
            CookieManager.getInstance().flush();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame()) return;
            String d = String.valueOf(error.getDescription());
            fail(id, tab, d.contains("CLEARTEXT") ? "This site has no secure connection."
                    : error.getErrorCode() == ERROR_HOST_LOOKUP ? "No such site, or no internet."
                    : error.getErrorCode() == ERROR_CONNECT || error.getErrorCode() == ERROR_TIMEOUT ? "The site did not answer."
                    : d.replace("net::", ""));
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            if (error.getUrl().equals(tab.url)) fail(id, tab, "Its certificate is not valid.");
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            destroy(tab);
            fail(id, tab, "The page crashed.");
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {
        private final String id;
        private final Tab tab;

        Chrome(String id, Tab tab) {
            this.id = id;
            this.tab = tab;
        }

        @Override
        public void onReceivedTitle(WebView view, String title) {
            patch(id, "title", title);
        }

        @Override
        public boolean onCreateWindow(WebView view, boolean dialog, boolean gesture, Message result) {
            if (!gesture) return false;
            String next = "w" + (++made);
            Tab t = add(next);
            t.url = "about:blank";
            say(object("t", "open", "adopt", next, "from", id));
            ((WebView.WebViewTransport) result.obj).setWebView(t.view);
            result.sendToTarget();
            return true;
        }

        @Override
        public void onCloseWindow(WebView view) {
            say(object("t", "closed", "id", id));
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            return chooser.test(callback, params);
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            callback.invoke(origin, false, false);
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            leaveFull();
            full = view;
            fullDone = callback;
            root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }

        @Override
        public void onHideCustomView() {
            leaveFull();
        }
    }

    private void leaveFull() {
        if (full == null) return;
        root.removeView(full);
        full = null;
        WebChromeClient.CustomViewCallback done = fullDone;
        fullDone = null;
        if (done != null) done.onCustomViewHidden();
    }

    private void other(Uri u) {
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(activity, "Nothing here can open that.", Toast.LENGTH_LONG).show();
        }
    }

    // ---- downloads ----------------------------------------------------------------------------------------------------------------------------------

    private final Map<String, Uri> saved = new HashMap<>();

    private void item(String key, String name, String url, long received, long total, String state) {
        say(object("t", "download", "item", object("id", key, "name", name, "url", url, "received", received, "total", Math.max(total, 0), "state", state)));
    }

    private void fetch(WebView view, String url, String agent, String disposition, String mime) {
        if (url.startsWith("blob:") || url.startsWith("data:")) {
            String key = "p" + (++made);
            Save.fromPage(activity, view, url, mime, (name, at) -> {
                if (at != null) saved.put(key, at);
                Toast.makeText(activity, at != null ? "Saved to Downloads" : "Could not save the file.", Toast.LENGTH_SHORT).show();
                item(key, name, "", 0, 0, at != null ? "done" : "failed");
            });
            return;
        }
        if (!Web.allowed(url)) return;
        String name = Web.fileName(URLUtil.guessFileName(url, disposition, mime));
        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) request.addRequestHeader("Cookie", cookie);
            request.addRequestHeader("User-Agent", agent);
            request.setMimeType(mime);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            DownloadManager manager = activity.getSystemService(DownloadManager.class);
            long number = manager.enqueue(request);
            loading.put("d" + number, number);
            item("d" + number, name, url, 0, 0, "progress");
            watch(manager, "d" + number, number, name, url);
        } catch (RuntimeException e) {
            item("d" + (++made), name, url, 0, 0, "failed");
        }
    }

    private void watch(DownloadManager manager, String key, long number, String name, String url) {
        main.postDelayed(() -> {
            if (!loading.containsKey(key) || activity.isDestroyed()) return;
            try (Cursor c = manager.query(new DownloadManager.Query().setFilterById(number))) {
                if (c == null || !c.moveToFirst()) {
                    loading.remove(key);
                    item(key, name, url, 0, 0, "cancelled");
                    return;
                }
                int status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                long got = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                long all = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                boolean done = status == DownloadManager.STATUS_SUCCESSFUL, failed = status == DownloadManager.STATUS_FAILED;
                item(key, name, url, got, all, done ? "done" : failed ? "failed" : "progress");
                if (done) saved.put(key, manager.getUriForDownloadedFile(number));
                if (done || failed) loading.remove(key);
                else watch(manager, key, number, name, url);
            }
        }, 1000);
    }

    private void download(String key, String what) {
        DownloadManager manager = activity.getSystemService(DownloadManager.class);
        if ("cancel".equals(what)) {
            Long number = loading.remove(key);
            if (number != null) manager.remove(number);
            return;
        }
        Uri at = saved.get(key);
        Intent intent = "open".equals(what) && at != null
                ? new Intent(Intent.ACTION_VIEW).setDataAndType(at, activity.getContentResolver().getType(at)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                : new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS);
        try {
            activity.startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(activity, "Nothing here can open that.", Toast.LENGTH_LONG).show();
        }
    }
}
