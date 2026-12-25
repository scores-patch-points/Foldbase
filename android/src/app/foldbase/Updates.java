package app.foldbase;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.net.ConnectivityManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Properties;

/** Keeps the app the newest there is: its pages from foldbase.org (Updater, Copies) and itself from GitHub (Installer). One for the whole app. */
final class Updates implements Updater.Net {
    private static final String TAG = "foldbase-update";
    private static final long AGAIN_MS = 5 * 60 * 1000;   // typed gap: hand-set, and the next one: how soon the site is asked again, and how often while the app is open
    static final long WHILE_OPEN_MS = 30 * 60 * 1000;
    private static Updates one;

    final Copies copies;
    final Installer installer;
    /** where updates come from. Only a debug build can be pointed elsewhere, by a file that only a computer trusted for debugging can write. */
    final String site, releases;
    /** out of sight for this long, and with nothing being typed, a page may start over and the app may be replaced */
    final long awayMs;

    private final ConnectivityManager network;
    private final Updater updater;
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean looking;
    private long looked = -AGAIN_MS;

    static synchronized Updates of(Context context) {
        if (one == null) one = new Updates(context.getApplicationContext());
        return one;
    }

    private Updates(Context app) {
        Properties set = new Properties();
        if ((app.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            try (InputStream in = new FileInputStream(new File(app.getFilesDir(), "update-from"))) {
                set.load(in);
            } catch (IOException e) {
                // not pointed anywhere else
            }
        }
        site = set.getProperty("site", "https://foldbase.org");
        releases = set.getProperty("releases", "https://github.com/scores-patch-points/Foldbase/releases");
        awayMs = Long.parseLong(set.getProperty("away", String.valueOf(30 * 60 * 1000)));   // typed gap: hand-set
        network = app.getSystemService(ConnectivityManager.class);
        try (InputStream in = app.getAssets().open("files.txt")) {
            ByteArrayOutputStream list = new ByteArrayOutputStream();
            byte[] some = new byte[16 * 1024];
            for (int got; (got = in.read(some)) >= 0; ) list.write(some, 0, got);
            copies = new Copies(new File(app.getFilesDir(), "pages"), FileList.parse(list.toByteArray()), path -> app.getAssets().open("www/" + path));
        } catch (IOException e) {
            throw new IllegalStateException("this APK was built without its list of files", e);
        }
        updater = new Updater(copies, this);
        installer = new Installer(app, this);
    }

    /** look for something newer, away from the screen; `then` runs on the main thread when there has been a look */
    void look(Runnable then) {
        long now = SystemClock.elapsedRealtime();
        if (looking || now - looked < AGAIN_MS) return;
        looking = true;
        new Thread(() -> {
            try {
                Updater.Did did = updater.pages(System.currentTimeMillis());
                Log.i(TAG, "pages: " + did + (did == Updater.Did.FAILED ? " (" + updater.why + ")" : ""));
                Log.i(TAG, "app: " + installer.look(System.currentTimeMillis()));
            } catch (RuntimeException e) {
                Log.w(TAG, "the look for updates ended", e);   // an update must never take the app down with it
            }
            main.post(() -> {
                looking = false;
                looked = SystemClock.elapsedRealtime();
                then.run();
            });
        }, "updates").start();
    }

    @Override
    public boolean metered() { return network.isActiveNetworkMetered(); }

    @Override
    public boolean sparing() { return network.getRestrictBackgroundStatus() == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED; }

    @Override
    public InputStream get(String path) throws IOException {
        HttpURLConnection c = ask(site + "/" + path, "GET");
        if (c.getResponseCode() != 200) {
            int code = c.getResponseCode();
            c.disconnect();
            throw new IOException("the site answered " + code);
        }
        return c.getInputStream();
    }

    /** one request, with nothing in it about this phone or person. A redirect is not followed. */
    static HttpURLConnection ask(String address, String method) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(address).openConnection();
        c.setRequestMethod(method);
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(15_000);   // typed gap: hand-set, like the next
        c.setReadTimeout(30_000);
        c.setRequestProperty("User-Agent", "Foldbase");
        c.setRequestProperty("Cache-Control", "no-cache");
        return c;
    }
}
