package app.syncroom.mobile;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.content.ContextCompat;

public class SyncRoomForegroundService extends Service {
    public static final String CHANNEL_ID = "syncroom_voice_channel";
    public static final int NOTIFICATION_ID = 1001;
    public static final String EXTRA_ROOM_ID = "room_id";

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String roomId = intent != null ? intent.getStringExtra(EXTRA_ROOM_ID) : "";
        if (roomId == null) {
            roomId = "";
        }
        createChannelIfNeeded();

        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder = new Notification.Builder(this, CHANNEL_ID);
        } else {
            builder = new Notification.Builder(this);
        }

        String text = "host-tunnel".equals(roomId)
                ? "Server & Cloudflare Tunnel aktif di perangkat ini"
                : !roomId.isEmpty()
                        ? "Ruang " + roomId + " terhubung"
                        : "Sesi menonton sedang berjalan";

        Notification notification = builder
                .setContentTitle("LDR Room aktif")
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setOngoing(true)
                .build();

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                boolean hasMicPerm = ContextCompat.checkSelfPermission(
                        this,
                        Manifest.permission.RECORD_AUDIO
                ) == PackageManager.PERMISSION_GRANTED;
                int fgsType = (!"host-tunnel".equals(roomId) && hasMicPerm)
                        ? (ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                        : ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
                startForeground(NOTIFICATION_ID, notification, fgsType);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable ignored) {
            // Never crash the app on strict OEM foreground service restrictions
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private void createChannelIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        "Sesi LDR Room",
                        NotificationManager.IMPORTANCE_LOW
                );
                manager.createNotificationChannel(channel);
            }
        }
    }
}
