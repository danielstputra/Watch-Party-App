package app.syncroom.mobile;

import android.app.Activity;
import android.app.DownloadManager;
import android.app.PictureInPictureParams;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.util.Base64;
import android.util.Rational;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;

@CapacitorPlugin(name = "SyncRoomPlayer")
public class SyncRoomPlayerPlugin extends Plugin {
    private double currentTimeSec = 0.0;
    private double durationSec = 0.0;
    private boolean isPlaying = false;
    private double playbackRate = 1.0;

    @PluginMethod
    public void loadLocalUri(PluginCall call) {
        String uri = call.getString("uri");
        if (uri == null || uri.trim().isEmpty()) {
            call.reject("URI video lokal wajib diisi.");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("durationSec", durationSec);
        call.resolve(ret);
    }

    @PluginMethod
    public void play(PluginCall call) {
        isPlaying = true;
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        isPlaying = false;
        call.resolve();
    }

    @PluginMethod
    public void seek(PluginCall call) {
        Double seconds = call.getDouble("seconds", 0.0);
        currentTimeSec = Math.max(0.0, seconds != null ? seconds : 0.0);
        call.resolve();
    }

    @PluginMethod
    public void setPlaybackRate(PluginCall call) {
        Double rate = call.getDouble("rate", 1.0);
        double safe = rate != null ? rate : 1.0;
        playbackRate = Math.max(0.5, Math.min(2.0, safe));
        call.resolve();
    }

    @PluginMethod
    public void setMuted(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void setSubtitleTrack(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void getSnapshot(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("currentTimeSec", currentTimeSec);
        ret.put("durationSec", durationSec);
        ret.put("isPlaying", isPlaying);
        ret.put("playbackRate", playbackRate);
        call.resolve(ret);
    }

    @PluginMethod
    public void enterPictureInPicture(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve(new JSObject().put("entered", false));
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PictureInPictureParams params = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(16, 9))
                    .build();
            boolean entered = activity.enterPictureInPictureMode(params);
            call.resolve(new JSObject().put("entered", entered));
        } else {
            call.resolve(new JSObject().put("entered", false));
        }
    }

    @PluginMethod
    public void startVoiceForegroundService(PluginCall call) {
        String roomId = call.getString("roomId", "");
        try {
            Intent intent = new Intent(getContext(), SyncRoomForegroundService.class);
            intent.putExtra(SyncRoomForegroundService.EXTRA_ROOM_ID, roomId);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                getContext().startForegroundService(intent);
            } else {
                getContext().startService(intent);
            }
            call.resolve(new JSObject().put("started", true));
        } catch (Throwable ignored) {
            call.resolve(new JSObject().put("started", false));
        }
    }

    @PluginMethod
    public void stopVoiceForegroundService(PluginCall call) {
        Intent intent = new Intent(getContext(), SyncRoomForegroundService.class);
        getContext().stopService(intent);
        call.resolve();
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String downloadUrl = call.getString("url");
        String version = call.getString("version", "latest");
        if (downloadUrl == null || downloadUrl.trim().isEmpty()) {
            call.reject("URL unduhan APK tidak valid.");
            return;
        }

        Context ctx = getContext();
        // Android 8+ requires user permission to install unknown APKs per app
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
            );
            permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(permIntent);
            JSObject pending = new JSObject();
            pending.put("started", false);
            pending.put("needsPermission", true);
            call.resolve(pending);
            return;
        }

        String fileName = "syncroom-v" + version.replaceAll("[^a-zA-Z0-9._-]", "") + ".apk";
        File targetDir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (targetDir == null) {
            call.reject("Penyimpanan unduhan tidak tersedia.");
            return;
        }
        File targetFile = new File(targetDir, fileName);
        if (targetFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            targetFile.delete();
        }

        DownloadManager dm = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) {
            call.reject("DownloadManager tidak tersedia di perangkat ini.");
            return;
        }

        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(downloadUrl))
                .setTitle("SyncRoom v" + version)
                .setDescription("Mengunduh pembaruan aplikasi...")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationUri(Uri.fromFile(targetFile))
                .setMimeType("application/vnd.android.package-archive");

        long downloadId = dm.enqueue(request);

        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                long finishedId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                if (finishedId != downloadId) {
                    return;
                }
                try {
                    context.unregisterReceiver(this);
                } catch (IllegalArgumentException ignored) {
                    // Receiver already released
                }
                launchApkInstaller(context, targetFile);
            }
        };

        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ctx.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            ctx.registerReceiver(receiver, filter);
        }

        JSObject ret = new JSObject();
        ret.put("started", true);
        ret.put("needsPermission", false);
        call.resolve(ret);
    }

    private void launchApkInstaller(Context context, File apkFile) {
        if (!apkFile.exists()) {
            return;
        }
        Uri apkUri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                apkFile
        );
        Intent installIntent = new Intent(Intent.ACTION_VIEW);
        installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
        installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(installIntent);
    }

    @PluginMethod
    public void startStandaloneHost(PluginCall call) {
        final String turnUrls = call.getString("turnUrls", "");
        final String turnUser = call.getString("turnUsername", "");
        final String turnCred = call.getString("turnCredential", "");
        new Thread(() -> {
            try {
                StandaloneHostManager.StartResult res =
                        StandaloneHostManager.start(getContext(), turnUrls, turnUser, turnCred);
                JSObject ret = new JSObject();
                ret.put("started", res.started);
                if (res.publicUrl != null) ret.put("publicUrl", res.publicUrl);
                if (res.localUrl != null) ret.put("localUrl", res.localUrl);
                if (res.error != null) ret.put("error", res.error);
                call.resolve(ret);
            } catch (Throwable t) {
                JSObject ret = new JSObject();
                ret.put("started", false);
                ret.put("error", "Gagal memulai mode host standalone: " + t.getMessage());
                call.resolve(ret);
            }
        }, "ldr-start-standalone").start();
    }

    @PluginMethod
    public void stopStandaloneHost(PluginCall call) {
        StandaloneHostManager.stop();
        call.resolve(new JSObject().put("stopped", true));
    }

    @PluginMethod
    public void getStandaloneHostStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("running", StandaloneHostManager.isRunning());
        String url = StandaloneHostManager.getActivePublicUrl();
        if (url != null) ret.put("publicUrl", url);
        call.resolve(ret);
    }

    @PluginMethod
    public void setPipEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        MainActivity.setPipEnabled(enabled, getActivity());
        call.resolve(new JSObject().put("enabled", enabled));
    }

    @PluginMethod
    public void setOrientation(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve(new JSObject().put("applied", false));
            return;
        }
        String mode = call.getString("mode", "auto");
        final int requested;
        if ("landscape".equalsIgnoreCase(mode)) {
            requested = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        } else if ("portrait".equalsIgnoreCase(mode)) {
            requested = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
        } else {
            requested = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
        }
        activity.runOnUiThread(() -> activity.setRequestedOrientation(requested));
        call.resolve(new JSObject().put("applied", true));
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.resolve(new JSObject().put("opened", false));
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve(new JSObject().put("opened", true));
        } catch (Throwable ignored) {
            call.resolve(new JSObject().put("opened", false));
        }
    }

    @PluginMethod
    public void shareContent(PluginCall call) {
        String text = call.getString("text", "");
        String title = call.getString("title", "Bagikan LDR Room");
        String imageBase64 = call.getString("imageBase64", null);
        String filename = call.getString("filename", "ldr-room-qr.png");
        String targetPackage = call.getString("packageName", null);

        Context ctx = getContext();
        Activity activity = getActivity();
        Context launchCtx = activity != null ? activity : ctx;

        try {
            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            if (imageBase64 != null && !imageBase64.isEmpty()) {
                String cleanBase64 = imageBase64;
                int commaIdx = cleanBase64.indexOf(',');
                if (commaIdx >= 0) {
                    cleanBase64 = cleanBase64.substring(commaIdx + 1);
                }
                byte[] bytes = Base64.decode(cleanBase64, Base64.DEFAULT);
                String safeName = (filename == null || filename.trim().isEmpty())
                        ? "ldr-room-qr.png"
                        : filename.replaceAll("[^a-zA-Z0-9._-]", "");
                File outFile = new File(ctx.getCacheDir(), safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                }
                Uri contentUri = FileProvider.getUriForFile(
                        ctx,
                        ctx.getPackageName() + ".fileprovider",
                        outFile
                );
                sendIntent.setType("image/png");
                sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                if (text != null && !text.isEmpty()) {
                    sendIntent.putExtra(Intent.EXTRA_TEXT, text);
                }
            } else {
                sendIntent.setType("text/plain");
                sendIntent.putExtra(Intent.EXTRA_TEXT, text != null ? text : "");
            }

            if (targetPackage != null && !targetPackage.trim().isEmpty()) {
                Intent targeted = new Intent(sendIntent);
                targeted.setPackage(targetPackage.trim());
                if (targeted.resolveActivity(ctx.getPackageManager()) != null) {
                    if (activity == null) {
                        targeted.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    }
                    launchCtx.startActivity(targeted);
                    call.resolve(new JSObject().put("shared", true).put("targeted", true));
                    return;
                }
            }

            Intent chooser = Intent.createChooser(sendIntent, title);
            if (activity == null) {
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            }
            launchCtx.startActivity(chooser);
            call.resolve(new JSObject().put("shared", true).put("targeted", false));
        } catch (Throwable e) {
            call.resolve(new JSObject().put("shared", false).put("error", e.getMessage()));
        }
    }

    @PluginMethod
    public void destroy(PluginCall call) {
        isPlaying = false;
        currentTimeSec = 0.0;
        durationSec = 0.0;
        call.resolve();
    }
}
