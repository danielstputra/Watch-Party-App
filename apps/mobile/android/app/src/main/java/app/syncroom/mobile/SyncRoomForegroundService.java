package app.syncroom.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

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

        String text = !roomId.isEmpty()
                ? "Ruang " + roomId + " terhubung"
                : "Sesi menonton sedang berjalan";

        Notification notification = builder
                .setContentTitle("SyncRoom aktif")
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setOngoing(true)
                .build();

        startForeground(NOTIFICATION_ID, notification);
        return START_STICKY;
    }

    private void createChannelIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        "Sesi SyncRoom",
                        NotificationManager.IMPORTANCE_LOW
                );
                manager.createNotificationChannel(channel);
            }
        }
    }
}
