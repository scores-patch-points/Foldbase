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

/** The app: the web app from the APK in a web view, and the radio handed to it as a message port. */
public final class MainActivity extends Activity {
    private static final int CHOOSE = 2;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView web;
    private Radio radio;
    private Bridge bridge;
    private WebMessagePort port;
    private boolean loading;
    private ValueCallback<Uri[]> choosing;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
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
        web.setDownloadListener((url, agent, disposition, mime, length) -> Toast.makeText(this, "Saving files out of this app does not work yet.", Toast.LENGTH_LONG).show());

        FrameLayout root = new FrameLayout(this);
        root.addView(web);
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

        web.loadUrl(Site.HOME);
        offer(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        offer(intent);
    }

    /** a foldbase://link#join=... address, from a camera or another app: nothing is joined until the person says so */
    private void offer(Intent intent) {
        Uri u = intent == null ? null : intent.getData();
        if (u == null || !"foldbase".equals(u.getScheme()) || !"link".equals(u.getHost())) return;
        intent.setData(null);
        String page = Site.linkPage(u.getEncodedFragment());
        if (page == null) {
            Toast.makeText(this, "That is not a Foldbase link.", Toast.LENGTH_LONG).show();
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
                    return answer(200, "OK", Site.mime(asset), getAssets().open(asset));
                } catch (IOException e) {
                    // not in the APK
                }
            }
            return answer(404, "Not found", "text/plain", new ByteArrayInputStream(new byte[0]));
        }

        private WebResourceResponse answer(int status, String reason, String mime, InputStream body) {
            return new WebResourceResponse(mime, "UTF-8", status, reason, Collections.singletonMap("Cache-Control", "no-store"), body);
        }

        /** only the app's own pages are shown here; a web address opens in the browser, where it cannot reach the radio */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            String scheme = u.getScheme();
            if (!request.isForMainFrame() || Site.HOST.equals(u.getHost()) || "blob".equals(scheme) || "data".equals(scheme)) return false;
            if ("foldbase".equals(scheme)) {
                offer(new Intent(Intent.ACTION_VIEW, u));
            } else if ("http".equals(scheme) || "https".equals(scheme) || "mailto".equals(scheme) || "tel".equals(scheme)) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "Nothing here can open that.", Toast.LENGTH_LONG).show();
                }
            }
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
    }

    private void drop() {
        if (port != null) {
            port.close();
            port = null;
        }
        bridge.page(null);
    }

    private final class Chooser extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (choosing != null) choosing.onReceiveValue(null);
            choosing = callback;
            Intent intent = params.createIntent();
            if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            try {
                startActivityForResult(intent, CHOOSE);
            } catch (ActivityNotFoundException e) {
                choosing = null;
                return false;
            }
            return true;
        }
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
        radio.visible(true);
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
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        drop();
        radio.close();
        web.destroy();
        super.onDestroy();
    }
}
