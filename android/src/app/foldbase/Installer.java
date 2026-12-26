package app.foldbase;

import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.os.Build;
import android.util.Log;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Set;

/**
 * Replaces the app itself with GitHub's newest release. Android 12 and later let an app do that to itself without asking; when Android does ask, the person
 * is told so first (MainActivity.askToInstall). Installing ends the app, so it is done only when nobody is using it, or when they press Update.
 */
final class Installer {
    private static final String TAG = "foldbase-update";
    private static final int JOB = 1;
    private static final long DAY_MS = 24L * 60 * 60 * 1000, MAX_APK = 300L * 1024 * 1024;   // typed gap: hand-set

    private final Context app;
    private final Updates updates;
    private final SharedPreferences kept;
    private final File apk;

    Installer(Context app, Updates updates) {
        this.app = app;
        this.updates = updates;
        kept = app.getSharedPreferences("update", Context.MODE_PRIVATE);
        File dir = new File(app.getFilesDir(), "shell");
        dir.mkdirs();
        apk = new File(dir, "foldbase.apk");
        if (ready() == 0) apk.delete();
        // a session that was left half way
        PackageInstaller installer = app.getPackageManager().getPackageInstaller();
        for (PackageInstaller.SessionInfo s : installer.getMySessions()) abandon(installer, s.getSessionId());
    }

    private static void abandon(PackageInstaller installer, int id) {
        try {
            installer.abandonSession(id);
        } catch (RuntimeException e) {
            // already over
        }
    }

    private PackageInfo own() {
        try {
            return app.getPackageManager().getPackageInfo(app.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }

    private static Set<String> signers(PackageInfo p) {
        Set<String> all = new HashSet<>();
        SigningInfo s = p.signingInfo;
        if (s != null && s.getApkContentsSigners() != null) for (Signature one : s.getApkContentsSigners()) all.add(one.toCharsString());
        return all;
    }

    /** the versionCode of the release that is here, checked, and newer than the app; or 0 */
    int ready() {
        int code = kept.getInt("ready", 0);
        return code > own().getLongVersionCode() && apk.isFile() ? code : 0;
    }

    /** ask GitHub which release is the newest, and fetch it if it is newer. Off the main thread. */
    String look(long now) {
        try {
            HttpURLConnection c = Updates.ask(updates.releases + "/latest", "HEAD");
            int status = c.getResponseCode();
            int code = status / 100 == 3 ? Updater.releaseCode(c.getHeaderField("Location")) : 0;
            c.disconnect();
            if (code == 0) return "GitHub names no release";
            if (code <= own().getLongVersionCode()) return "current";
            if (code == ready()) return "ready";
            if (code == kept.getInt("refused", 0)) return "that release was refused";
            if (code == kept.getInt("againCode", 0) && now < kept.getLong("again", 0) && kept.getLong("again", 0) - now <= DAY_MS) return "that release could not be fetched: tried again later";
            if (updates.metered() && !Updater.may(true, true, updates.sparing(), waited(code, now))) return "waits for a connection that is not metered";
            kept.edit().remove("ready").apply();
            try {
                download(updates.releases + "/download/android-" + code + "/foldbase.apk");
            } catch (IOException e) {
                int tries = code == kept.getInt("againCode", 0) ? kept.getInt("tries", 0) + 1 : 1;   // less and less often: the file is some 40 MB
                kept.edit().putInt("againCode", code).putInt("tries", tries).putLong("again", now + Copies.pause(tries)).apply();
                throw e;
            }
            String why = check();
            if (why != null) {
                apk.delete();
                kept.edit().putInt("refused", code).apply();
                return "refused: " + why;
            }
            kept.edit().putInt("ready", code).putLong("readyAt", now).remove("failed").remove("asks").remove("askedAt").apply();
            return "ready";
        } catch (IOException e) {
            return "failed (" + e.getMessage() + ")";
        }
    }

    private long waited(int code, long now) {
        long since = kept.getLong("waiting", 0);
        if (since > 0 && since <= now) return now - since;
        kept.edit().putLong("waiting", now).apply();
        return 0;
    }

    /** the file, through GitHub's redirects, never to an address less safe than the first */
    private void download(String address) throws IOException {
        for (int hops = 0; hops < 5; hops++) {
            HttpURLConnection c = Updates.ask(address, "GET");
            int status = c.getResponseCode();
            if (status / 100 == 3) {
                URL to = new URL(new URL(address), String.valueOf(c.getHeaderField("Location")));
                c.disconnect();
                if (!to.getProtocol().equals(new URL(address).getProtocol())) throw new IOException("sent somewhere less safe");
                address = to.toString();
                continue;
            }
            if (status != 200) throw new IOException("GitHub answered " + status);
            File tmp = new File(apk.getPath() + ".new");
            try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
                if (tmp.getParentFile().getUsableSpace() < 100L * 1024 * 1024 + 2 * Math.max(0, c.getContentLengthLong())) throw new IOException("little room left on this phone");   // typed gap: hand-set
                long n = 0;
                byte[] some = new byte[64 * 1024];
                for (int got; (got = in.read(some)) >= 0; ) {
                    if ((n += got) > MAX_APK) throw new IOException("the file is too large");
                    out.write(some, 0, got);
                }
                long said = c.getContentLengthLong();
                if (said >= 0 && n != said) throw new IOException("the file was cut short");
                out.getFD().sync();
                if (!tmp.renameTo(apk)) throw new IOException("could not keep the file");
            } finally {
                tmp.delete();
            }
            kept.edit().remove("waiting").apply();
            return;
        }
        throw new IOException("sent round in circles");
    }

    /** null if the file may replace this app, or why not */
    private String check() {
        PackageInfo it = app.getPackageManager().getPackageArchiveInfo(apk.getPath(), PackageManager.GET_SIGNING_CERTIFICATES), own = own();
        if (it == null) return "not an app";
        return Updater.refuse(it.packageName, it.getLongVersionCode(), signers(it), own.packageName, own.getLongVersionCode(), signers(own));
    }

    /** the app went out of sight: if it stays there, it may be replaced */
    void outOfSight() {
        if (ready() == 0 || mustAsk(System.currentTimeMillis())) return;
        app.getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(JOB, new ComponentName(app, Job.class))
                .setMinimumLatency(updates.awayMs).setOverrideDeadline(updates.awayMs + 60 * 60 * 1000).build());
    }

    void inSight() { app.getSystemService(JobScheduler.class).cancel(JOB); }

    /** Android will ask, or the quiet way has had days and did not happen */
    private boolean mustAsk(long now) {
        return Build.VERSION.SDK_INT < 31 || kept.getInt("asks", 0) == 2 || kept.getInt("asks", 0) == 1 && !allowed() || now - kept.getLong("readyAt", now) > 3 * DAY_MS;   // typed gap: hand-set
    }

    /** "Allow from this source" is on: Android wants that once, before an app may update itself quietly */
    private boolean allowed() { return app.getPackageManager().canRequestPackageInstalls(); }

    /** whether to tell the person now that Android wants their yes: at most once a day */
    boolean shouldTell(long now) { return ready() != 0 && mustAsk(now) && now - kept.getLong("askedAt", 0) > DAY_MS; }

    void told(long now) { kept.edit().putLong("askedAt", now).apply(); }

    /** hand it to Android. `pressed`: the person pressed Update, so Android may show its own question. */
    void install(boolean pressed) {
        String why = ready() == 0 ? "nothing here" : check();   // again: the running app may have changed since
        if (why != null) {
            Log.i(TAG, "not installed: " + why);
            kept.edit().remove("ready").apply();
            return;
        }
        PackageInstaller installer = app.getPackageManager().getPackageInstaller();
        int id = 0;
        try {
            PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            p.setAppPackageName(app.getPackageName());
            p.setSize(apk.length());
            if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            id = installer.createSession(p);
            try (PackageInstaller.Session s = installer.openSession(id)) {
                try (InputStream in = new FileInputStream(apk); OutputStream out = s.openWrite("foldbase", 0, apk.length())) {
                    byte[] some = new byte[64 * 1024];
                    for (int got; (got = in.read(some)) >= 0; ) out.write(some, 0, got);
                    s.fsync(out);
                }
                if (!pressed && (MainActivity.visible || MainActivity.busy)) {   // someone came back meanwhile: installing would end the app under their hands
                    abandon(installer, id);
                    return;
                }
                Intent back = new Intent(app, Result.class).putExtra("pressed", pressed);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);   // Android writes its answer into it
                s.commit(PendingIntent.getBroadcast(app, id, back, flags).getIntentSender());
            }
        } catch (IOException | RuntimeException e) {
            Log.w(TAG, "could not install", e);
            if (id != 0) abandon(installer, id);
        }
    }

    private void answered(Context context, Intent answer) {
        int status = answer.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE), id = answer.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, 0);
        Log.i(TAG, "Android answered " + status + " " + answer.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        if (status == PackageInstaller.STATUS_SUCCESS) return;
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent question = answer.getParcelableExtra(Intent.EXTRA_INTENT);
            if (question != null && answer.getBooleanExtra("pressed", false) && MainActivity.visible) {
                context.startActivity(question.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } else {
                kept.edit().putInt("asks", allowed() ? 2 : 1).apply();   // said to the person the next time they open the app
                abandon(app.getPackageManager().getPackageInstaller(), id);
            }
            return;
        }
        // the person said no, or there is no room: nothing is wrong with the release. Told again another day.
        if (status == PackageInstaller.STATUS_FAILURE_ABORTED || status == PackageInstaller.STATUS_FAILURE_STORAGE) return;
        int failed = kept.getInt("failed", 0) + 1;
        if (failed < 3) kept.edit().putInt("failed", failed).apply();   // typed gap: hand-set
        else kept.edit().putInt("refused", kept.getInt("ready", 0)).remove("ready").remove("failed").apply();
    }

    /** Android's answer */
    public static final class Result extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent answer) { Updates.of(context).installer.answered(context, answer); }
    }

    /** runs once the app has been out of sight for a while */
    public static final class Job extends JobService {
        @Override
        public boolean onStartJob(JobParameters job) {
            if (MainActivity.visible || MainActivity.busy) return false;
            new Thread(() -> {
                Updates.of(this).installer.install(false);
                jobFinished(job, false);
            }, "install").start();
            return true;
        }

        @Override
        public boolean onStopJob(JobParameters job) { return false; }
    }
}
