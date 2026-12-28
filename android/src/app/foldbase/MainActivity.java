package app.foldbase;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;
import android.view.WindowInsets;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.SecureRandom;
import java.util.Collections;

/** The app: the web app (the APK's copy, or a newer one: Copies) in a web view, and the radio handed to it as a message port. */
public final class MainActivity extends Activity {
    private static final int CHOOSE = 2;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView web;
    private Radio radio;
    private Bridge bridge;
    private WebMessagePort port, browserPort;
    private Browse browse;
    private boolean loading;
    private ValueCallback<Uri[]> choosing;

    /** read by Installer: the app is on screen, or was left with something not finished in it */
    static volatile boolean visible, busy;
    /** the page writes what is being typed (typed.js); an older page has nothing to do */
    private static final String SAVE_TYPED = "window.EODB_SAVE_TYPED&&EODB_SAVE_TYPED(),0";
    /** the page's own word on whether starting over would lose anything; an older page has none to give, and is left alone */
    private static final String QUIET = "!!(window.EODB_QUIET&&EODB_QUIET())";
    private Updates updates;
    private volatile Copies.Shown shown;
    /** what the page says of itself: 1 it opened, 2 it asks the person for something first. The page before it, still there for a moment, says nothing. */
    private static final String OPENED = "window.EODB_BEFORE?0:window.EODB_OPENED===true?1:window.EODB_OPENED==='asks'?2:0";
    private boolean answers = true, stuck;
    private int waited, loads;
    private long leftAt;
    private final Runnable trial = this::watch, look = this::lookForUpdates;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        updates = Updates.of(this);
        busy = false;
        radio = new Radio(this);
        bridge = new Bridge(radio);
        radio.open(bridge);

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Chooser());
        // the app's own files (an export, an attachment) are made inside its page: they go to the phone's Downloads
        web.setDownloadListener((url, agent, disposition, mime, length) -> {
            if (!url.startsWith("blob:") && !url.startsWith("data:")) return;
            Save.fromPage(this, web, url, mime, (name, at) -> Toast.makeText(this, at != null ? "Saved to Downloads" : "Could not save the file.", Toast.LENGTH_LONG).show());
        });

        FrameLayout root = new FrameLayout(this);
        root.addView(web);
        browse = new Browse(this, root, this::choose);   // the Browser's pages: web views of their own, over the app's
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);

        startOver();
        offer(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        offer(intent);
    }

    /** show the newest version of the pages that is here. A new one is on trial until it says that it opened. */
    private void startOver() {
        web.evaluateJavascript("window.EODB_BEFORE=true", null);   // the page that is there now is not the one that is asked about
        shown = updates.copies.start();
        load();
    }

    private void load() {
        main.removeCallbacks(trial);
        loads++;
        waited = 0;
        answers = true;
        web.loadUrl(Site.HOME);
        main.postDelayed(trial, 1000);
    }

    /**
     * Has the page opened? If it is a new version and has not in good time, the one before comes back. The shell asks the page's own window. Nothing is sent, so there is nothing a frame could send instead, and a frame from
     * elsewhere can neither read nor set what is asked for.
     */
    private void watch() {
        if (visible && ++waited > updates.copies.opensWithin()) {
            if (!updates.copies.onTrial()) return;
            Log.w("foldbase-update", "the new pages did not open: going back");
            shown = updates.copies.back();
            if (answers) load();
            else if (web.getWebViewRenderProcess() != null) {
                stuck = true;
                web.getWebViewRenderProcess().terminate();   // onRenderProcessGone starts again
            }
            return;
        }
        if (answers) {
            answers = false;
            int asked = loads;
            web.evaluateJavascript(OPENED, said -> {
                if (asked != loads) return;   // about a page that is gone
                answers = true;
                if ("1".equals(said)) {
                    updates.copies.opened(waited);
                    main.removeCallbacks(trial);
                } else if ("2".equals(said)) {
                    updates.copies.asks();
                    waited = 0;
                }
            });
        }
        main.postDelayed(trial, 1000);
    }

    private void lookForUpdates() {
        main.removeCallbacks(look);
        updates.look(this::askToInstall);
        main.postDelayed(look, Updates.WHILE_OPEN_MS);
    }

    /** only when Android will ask, which it does not once it lets the app update itself */
    private void askToInstall() {
        long now = System.currentTimeMillis();
        if (!visible || isFinishing() || !updates.installer.shouldTell(now)) return;
        updates.installer.told(now);
        new AlertDialog.Builder(this)
                .setTitle("A new Foldbase is ready")
                .setMessage("Android needs your yes to install it.")
                .setPositiveButton("Update", (dialog, which) -> new Thread(() -> updates.installer.install(true), "install").start())
                .setNegativeButton("Later", null)
                .show();
    }

    /** a foldbase://link#join=... address, from a camera or another app: nothing is joined until the person says so */
    private void offer(Intent intent) {
        Uri u = intent == null ? null : intent.getData();
        if (u == null || !Site.isLink(u.getScheme(), u.getHost(), u.getPath())) return;
        intent.setData(null);
        String google = "foldbase".equals(u.getScheme()) ? Site.googleAnswer(u.getEncodedFragment()) : null;
        if (google != null) {   // the page that began the sign-in is still there: loading another would lose what it kept for this answer
            web.evaluateJavascript("window.EODB_GOOGLE_ANSWER && window.EODB_GOOGLE_ANSWER('" + google + "')", null);
            return;
        }
        String page = Site.linkPage(u.getEncodedFragment());
        if (page == null) {
            Toast.makeText(this, "That is not a Foldbase link.", Toast.LENGTH_LONG).show();
            return;
        }
        if (page.startsWith(Site.HOME + "#i=")) {   // the page says who asks and what for, and nothing is accepted until it is pressed there
            web.loadUrl(page);
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Join a shared space?")
                .setMessage("This link adds someone's shared space to this app. Open it only if it came from a phone or a person you trust.")
                .setPositiveButton("Join", (dialog, which) -> web.loadUrl(page))
                .setNegativeButton("Cancel", null)
                .show();
    }

    private final class Pages extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            if (!Site.HOST.equals(u.getHost())) return null;
            String asset = Site.asset(u.getPath());
            if (asset != null) {
                try {
                    InputStream file = shown.open(asset);
                    if (file != null) return answer(200, "OK", Site.mime(asset), file);
                } catch (IOException e) {
                    // not in this version
                }
            }
            return answer(404, "Not found", "text/plain", new ByteArrayInputStream(new byte[0]));
        }

        private WebResourceResponse answer(int status, String reason, String mime, InputStream body) {
            return new WebResourceResponse(mime, "UTF-8", status, reason, Collections.singletonMap("Cache-Control", "no-store"), body);
        }

        /** only the app's own pages are shown here; a web address opens in the phone's browser. The Browser's pages are other web views (Browse), with no way to the radio */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            String scheme = u.getScheme();
            if (!request.isForMainFrame() || Site.HOST.equals(u.getHost()) || "blob".equals(scheme) || "data".equals(scheme)) return false;
            if ("foldbase".equals(scheme)) {
                offer(new Intent(Intent.ACTION_VIEW, u));
            } else if ("http".equals(scheme) || "https".equals(scheme) || "mailto".equals(scheme) || "tel".equals(scheme)
                    || "sms".equals(scheme) || "whatsapp".equals(scheme) || "tg".equals(scheme)) {   // the last three: an invite sent by another app
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "Nothing here can open that.", Toast.LENGTH_LONG).show();
                }
            }
            return true;
        }

        /** a new version that takes the web view down with it, or was stuck and ended by watch(). Otherwise as before: Android ends the app. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (!stuck && updates.copies.onTrial()) {
                if (detail.didCrash()) updates.copies.back();
            } else if (!stuck && !browse.any() && !(detail.didCrash() && updates.copies.crashed(System.currentTimeMillis()))) {   // with pages of the web open, one of them may have taken the renderer down: that is not the app's version failing
                return false;
            }
            recreate();
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap icon) {
            drop();
            loading = true;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (!loading || !url.startsWith(Site.ORIGIN + "/")) return;
            loading = false;
            view.evaluateJavascript("window.EODB_GOOGLE_BACK=true", null);   // this shell hands a Google sign-in back: the pages offer one only then
            handOver();
        }
    }

    /**
     * Give the page its end of a message port. A frame inside the page could send the page a port of its own, so the page takes only the one that comes
     * with a word set in the page itself first, which a frame from elsewhere cannot read.
     */
    private void handOver() {
        byte[] random = new byte[16];
        new SecureRandom().nextBytes(random);
        String word = "foldbase-radio-" + Finder.hex(random);
        web.evaluateJavascript("window.__radioWord='" + word + "'", done -> {
            WebMessagePort[] pair = web.createWebMessageChannel();
            WebMessagePort here = pair[0];
            port = here;
            here.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override
                public void onMessage(WebMessagePort from, WebMessage message) {
                    if (port == here) bridge.fromPage(message.getData());
                }
            });
            bridge.page(text -> main.post(() -> {
                if (port == here) here.postMessage(new WebMessage(text));
            }));
            web.postWebMessage(new WebMessage(word, new WebMessagePort[] { pair[1] }), Uri.parse(Site.ORIGIN));
        });
        // and a second port, for the Browser, by a word of its own: the radio's page code never sees it
        new SecureRandom().nextBytes(random);
        String browser = "foldbase-browser-" + Finder.hex(random);
        web.evaluateJavascript("window.__browserWord='" + browser + "'", done -> {
            WebMessagePort[] pair = web.createWebMessageChannel();
            WebMessagePort here = pair[0];
            browserPort = here;
            here.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override
                public void onMessage(WebMessagePort from, WebMessage message) {
                    if (browserPort == here) browse.fromPage(message.getData());
                }
            });
            browse.page(text -> main.post(() -> {
                if (browserPort == here) here.postMessage(new WebMessage(text));
            }));
            web.postWebMessage(new WebMessage(browser, new WebMessagePort[] { pair[1] }), Uri.parse(Site.ORIGIN));
        });
    }

    private void drop() {
        if (port != null) {
            port.close();
            port = null;
        }
        bridge.page(null);
        if (browserPort != null) {
            browserPort.close();
            browserPort = null;
        }
        browse.page(null);
    }

    private final class Chooser extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            return choose(callback, params);
        }
    }

    private boolean choose(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        if (choosing != null) choosing.onReceiveValue(null);
        choosing = callback;
        Intent intent = params.createIntent();
        if (params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(intent, CHOOSE);
        } catch (ActivityNotFoundException e) {
            choosing = null;
            return false;
        }
        return true;
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != CHOOSE || choosing == null) return;
        Uri[] chosen = null;
        if (result == RESULT_OK && data != null) {
            ClipData many = data.getClipData();
            if (many != null) {
                chosen = new Uri[many.getItemCount()];
                for (int i = 0; i < chosen.length; i++) chosen[i] = many.getItemAt(i).getUri();
            } else {
                chosen = WebChromeClient.FileChooserParams.parseResult(result, data);
            }
        }
        choosing.onReceiveValue(chosen);
        choosing = null;
    }

    private void back() {
        if (browse.back()) return;
        if (web.canGoBack()) web.goBack();
        else finish();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        back();
    }

    @Override
    protected void onStart() {
        super.onStart();
        visible = true;
        radio.visible(true);
        updates.installer.inSight();
        // away long enough, nothing being typed or chosen: the newer pages may be shown now rather than at the next start
        if (leftAt > 0 && SystemClock.elapsedRealtime() - leftAt >= updates.awayMs && updates.copies.hasNext() && !busy) {
            web.evaluateJavascript(QUIET, quiet -> {
                if ("true".equals(quiet) && !isDestroyed()) startOver();
            });
        }
        lookForUpdates();
        askToInstall();
    }

    @Override
    protected void onResume() {
        super.onResume();
        radio.update();   // a permission or a setting may have changed while away
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        radio.update();
    }

    @Override
    protected void onStop() {
        radio.visible(false);
        visible = false;
        leftAt = SystemClock.elapsedRealtime();
        CookieManager.getInstance().flush();   // a sign-in made just now is written before Android may end the app
        main.removeCallbacks(look);
        busy = true;
        web.evaluateJavascript(SAVE_TYPED, null);   // Android may end the app while it is away: what is being typed is written now
        boolean chooses = choosing != null;
        web.evaluateJavascript(QUIET, quiet -> busy = chooses || !"true".equals(quiet));
        updates.installer.outOfSight();
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        busy = false;
        drop();
        radio.close();
        web.destroy();
        super.onDestroy();
    }
}
