package app.foldbase;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.view.WindowManager;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.SecureRandom;
import java.util.Collections;

/**
 * Phone to phone over Bluetooth Low Energy: no pairing, no Wi-Fi, no internet, no Google services. Each phone advertises and looks at once; one connects to
 * the other (Finder says which) over an L2CAP channel, which is a stream like any other. The channel itself is not encrypted: what goes over it is sealed by
 * the app, and app/nearby.mjs admits only a phone that holds the space key.
 *
 * It runs only while the page has asked for it (a shared space is open) and the app is on screen. Everything here runs on the main thread except connecting,
 * accepting and the links themselves.
 */
@SuppressLint("MissingPermission")   // every use is behind problem(), and a permission taken away in the middle is caught
final class Radio implements Bridge.Radio {
    private static final String TAG = "foldbase-radio";
    private static final ParcelUuid SERVICE = ParcelUuid.fromString("cd618583-66d1-4c4d-ac2f-45d4a0baeec6");
    private static final long WHO_MS = 10_000;   // typed gap: how long a phone that connected has to say which one it is

    private final Activity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private Bridge bridge;
    private boolean wanted, visible;
    private volatile Finder finder;   // set while the radio is up
    private BluetoothServerSocket server;
    private BluetoothLeAdvertiser advertiser;
    private BluetoothLeScanner scanner;
    private AdvertiseCallback advertising;
    private ScanCallback scanning;

    private final BroadcastReceiver switched = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            update();   // Bluetooth was turned on or off
        }
    };

    Radio(Activity activity) {
        this.activity = activity;
    }

    void open(Bridge to) {
        bridge = to;
        activity.registerReceiver(switched, new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED));
    }

    void close() {
        activity.unregisterReceiver(switched);
        down();
    }

    void visible(boolean now) {
        visible = now;
        update();
    }

    @Override
    public void start() {
        main.post(() -> {
            wanted = true;   // Android's question comes only from ask(), when the page has said why
            update();
        });
    }

    @Override
    public void stop() {
        main.post(() -> {
            wanted = false;
            update();
        });
    }

    @Override
    public void ask() {
        main.post(() -> {
            try {
                if (!permitted()) {
                    // Android shows its question only a couple of times; after that the answer is changed in the app's settings
                    if (asked() && !wouldExplain()) activity.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", activity.getPackageName(), null)));
                    else request();
                } else if (adapter() != null && !adapter().isEnabled()) {
                    activity.startActivity(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE));
                } else if ("location".equals(problem())) {
                    activity.startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));
                } else {
                    down();
                    update();
                }
            } catch (RuntimeException e) {
                Log.w(TAG, "could not ask", e);
            }
        });
    }

    @Override
    public void refused(String tag) {
        Finder f = finder;
        if (f != null) f.refused(tag, SystemClock.elapsedRealtime());
    }

    @Override
    public void closed(String tag) {
        Finder f = finder;
        if (f != null) f.closed(tag, SystemClock.elapsedRealtime());
    }

    @Override
    public void count(int links) {
        // the screen stays on while a phone is connected: Android stops an app that is not on screen, and the sync with it
        main.post(() -> {
            if (links > 0) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    void update() {
        String problem = wanted && visible ? problem() : "stopped";
        if (problem != null) {
            down();
            bridge.closeAll();
            bridge.state(problem);
        } else if (finder == null) {
            up();
        }
    }

    private BluetoothAdapter adapter() {
        BluetoothManager manager = activity.getSystemService(BluetoothManager.class);
        return manager == null ? null : manager.getAdapter();
    }

    private static String[] needed() {
        return Build.VERSION.SDK_INT >= 31
                ? new String[] { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT }
                : new String[] { Manifest.permission.ACCESS_FINE_LOCATION };   // before Android 12, finding Bluetooth devices counted as knowing where you are
    }

    private boolean permitted() {
        for (String p : needed()) if (activity.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return false;
        return true;
    }

    private boolean wouldExplain() {
        for (String p : needed()) if (activity.shouldShowRequestPermissionRationale(p)) return true;
        return false;
    }

    /** whether Android has been asked, kept across restarts: a refusal must still read as refused (and not be asked again by itself) after the app is started again */
    private boolean asked() {
        return activity.getSharedPreferences("radio", Context.MODE_PRIVATE).getBoolean("asked", false);
    }

    private void request() {
        activity.getSharedPreferences("radio", Context.MODE_PRIVATE).edit().putBoolean("asked", true).apply();
        activity.requestPermissions(needed(), 1);
    }

    /** what stands in the way, in the page's word for it, or null */
    private String problem() {
        BluetoothAdapter adapter = adapter();
        if (adapter == null || !activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) return "unsupported";
        if (!permitted()) return asked() ? "denied" : "unasked";
        if (!adapter.isEnabled()) return "off";
        if (Build.VERSION.SDK_INT < 31 && !activity.getSystemService(LocationManager.class).isLocationEnabled()) return "location";
        return null;
    }

    private void up() {
        byte[] me = new byte[Finder.ID_BYTES];
        new SecureRandom().nextBytes(me);
        Finder f = new Finder(me);
        finder = f;
        try {
            BluetoothAdapter adapter = adapter();
            server = adapter.listenUsingInsecureL2capChannel();
            BluetoothServerSocket listening = server;
            new Thread(() -> take(listening, f), "radio-accept").start();

            advertiser = adapter.getBluetoothLeAdvertiser();
            if (advertiser == null) {
                f.cannotBeSeen();
            } else {
                advertising = new AdvertiseCallback() {
                    @Override
                    public void onStartFailure(int error) {
                        Log.w(TAG, "cannot advertise: " + error);
                        f.cannotBeSeen();
                    }
                };
                advertiser.startAdvertising(
                        new AdvertiseSettings.Builder().setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM).setConnectable(true).setTimeout(0).build(),
                        new AdvertiseData.Builder().setIncludeDeviceName(false).setIncludeTxPowerLevel(false).addServiceData(SERVICE, Finder.advert(server.getPsm(), me)).build(),
                        advertising);
            }

            scanner = adapter.getBluetoothLeScanner();
            scanning = new ScanCallback() {
                @Override
                public void onScanResult(int type, ScanResult result) {
                    seen(f, me, result);
                }

                @Override
                public void onScanFailed(int error) {
                    Log.w(TAG, "cannot look for phones: " + error);
                    bridge.state("failed");
                }
            };
            scanner.startScan(
                    Collections.singletonList(new ScanFilter.Builder().setServiceData(SERVICE, new byte[] { 1 }, new byte[] { (byte) 0xff }).build()),
                    new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(),
                    scanning);
            bridge.state("on");
        } catch (IOException | RuntimeException e) {
            Log.w(TAG, "the radio did not start", e);
            down();
            bridge.state(e instanceof SecurityException ? "denied" : "failed");
        }
    }

    private void down() {
        finder = null;
        try {
            if (scanner != null && scanning != null) scanner.stopScan(scanning);
        } catch (RuntimeException e) {
            Log.w(TAG, "stopping the scan", e);   // Bluetooth already off
        }
        try {
            if (advertiser != null && advertising != null) advertiser.stopAdvertising(advertising);
        } catch (RuntimeException e) {
            Log.w(TAG, "stopping the advertisement", e);
        }
        try {
            if (server != null) server.close();
        } catch (IOException e) {
            Log.w(TAG, "closing the listener", e);
        }
        scanner = null;
        scanning = null;
        advertiser = null;
        advertising = null;
        server = null;
    }

    private void seen(Finder f, byte[] me, ScanResult result) {
        ScanRecord record = result.getScanRecord();
        Finder.Seen other = record == null ? null : Finder.parse(record.getServiceData(SERVICE));
        if (other == null || finder != f || !f.dial(other, SystemClock.elapsedRealtime())) return;
        BluetoothDevice device = result.getDevice();
        new Thread(() -> {
            BluetoothSocket socket = null;
            try {
                socket = device.createInsecureL2capChannel(other.psm);
                socket.connect();
                Finder.sayWho(socket.getOutputStream(), me);
                f.connected(other.tag);
                hand(f, socket, other.tag);
            } catch (IOException | RuntimeException e) {
                Log.i(TAG, "could not connect: " + e.getMessage());
                f.failed(other.tag, SystemClock.elapsedRealtime());
                shut(socket);
            }
        }, "radio-connect").start();
    }

    private void take(BluetoothServerSocket listening, Finder f) {
        while (true) {
            BluetoothSocket socket;
            try {
                socket = listening.accept();
            } catch (IOException e) {
                return;   // closed by down()
            }
            new Thread(() -> {
                Runnable giveUp = () -> shut(socket);
                main.postDelayed(giveUp, WHO_MS);
                try {
                    String tag = Finder.readWho(socket.getInputStream());
                    main.removeCallbacks(giveUp);
                    f.connected(tag);
                    hand(f, socket, tag);
                } catch (IOException | RuntimeException e) {
                    shut(socket);
                }
            }, "radio-greet").start();
        }
    }

    private void hand(Finder f, BluetoothSocket socket, String tag) throws IOException {
        InputStream in = socket.getInputStream();
        OutputStream out = socket.getOutputStream();
        main.post(() -> {
            if (finder != f) shut(socket);   // the radio stopped while this was being set up
            else bridge.connected(in, out, socket, tag);
        });
    }

    private static void shut(BluetoothSocket socket) {
        if (socket == null) return;
        try {
            socket.close();
        } catch (IOException e) {
            Log.w(TAG, "closing", e);
        }
    }
}
