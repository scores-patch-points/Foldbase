package app.foldbase;

import android.app.Activity;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import android.webkit.WebView;

import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.IOException;
import java.io.OutputStream;
import java.util.function.BiConsumer;

/**
 * A file that exists only inside a page (a blob: or data: address), written to the phone's Downloads. A blob can be read only by the page that made it, so that
 * page is asked for its bytes and then asked again until it has them. It can only lie about its own file.
 */
final class Save {
    private static final int TRIES = 600, EVERY_MS = 200, MOST = 200 << 20;
    private static int count;

    /** done(name, uri) on the main thread; uri is null when it could not be saved */
    static void fromPage(Activity activity, WebView view, String url, String mime, BiConsumer<String, Uri> done) {
        Handler main = new Handler(Looper.getMainLooper());
        String key = "s" + (++count);
        view.evaluateJavascript("(function(u,k){var w=window;w.__fbSave=w.__fbSave||{};var n=(w.__fbNames||{})[u]||'';"
                + "fetch(u).then(function(r){return r.blob()}).then(function(b){if(b.size>" + MOST + ")throw 0;var f=new FileReader();f.onload=function(){w.__fbSave[k]={n:n,d:f.result}};f.readAsDataURL(b)})"
                + ".catch(function(){w.__fbSave[k]={n:n}})})(" + JSONObject.quote(url) + ",'" + key + "')", null);
        String ask = "(function(k){var s=(window.__fbSave||{})[k];if(!s)return '';delete window.__fbSave[k];return JSON.stringify(s)})('" + key + "')";
        main.postDelayed(new Runnable() {
            private int left = TRIES;

            @Override
            public void run() {
                if (activity.isDestroyed()) return;
                view.evaluateJavascript(ask, said -> {
                    try {
                        String json = (String) new JSONTokener(said).nextValue();
                        if (json.isEmpty()) {
                            if (--left > 0) main.postDelayed(this, EVERY_MS);
                            else done.accept("download", null);
                            return;
                        }
                        JSONObject got = new JSONObject(json);
                        write(activity, got.optString("n"), got.optString("d"), mime, done);
                    } catch (Exception e) {
                        done.accept("download", null);
                    }
                });
            }
        }, EVERY_MS);
    }

    private static void write(Activity activity, String asked, String data, String mime, BiConsumer<String, Uri> done) {
        new Thread(() -> {
            String name = Web.fileName(asked);
            Uri made = null;
            try {
                int comma = data.indexOf(',');
                if (!data.startsWith("data:") || comma < 0) throw new IOException("nothing to save");
                String head = data.substring(5, comma), type = head.split(";")[0];
                byte[] bytes = head.endsWith(";base64") ? Base64.decode(data.substring(comma + 1), Base64.DEFAULT) : Uri.decode(data.substring(comma + 1)).getBytes("UTF-8");
                if (type.isEmpty() || type.equals("application/octet-stream")) type = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
                if (name.indexOf('.') < 0) {
                    String end = MimeTypeMap.getSingleton().getExtensionFromMimeType(type);
                    if (end != null) name = name + "." + end;
                }
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, name);
                values.put(MediaStore.Downloads.MIME_TYPE, type);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri at = activity.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (at == null) throw new IOException("no room");
                try (OutputStream out = activity.getContentResolver().openOutputStream(at)) {
                    out.write(bytes);
                } catch (IOException e) {
                    activity.getContentResolver().delete(at, null, null);
                    throw e;
                }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                activity.getContentResolver().update(at, values, null, null);
                made = at;
            } catch (Exception e) {
                made = null;
            }
            String said = name;
            Uri uri = made;
            activity.runOnUiThread(() -> done.accept(said, uri));
        }, "save").start();
    }
}
