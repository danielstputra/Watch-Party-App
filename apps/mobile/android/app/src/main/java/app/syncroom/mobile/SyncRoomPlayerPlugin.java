package app.syncroom.mobile;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.Intent;
import android.os.Build;
import android.util.Rational;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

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
        Intent intent = new Intent(getContext(), SyncRoomForegroundService.class);
        intent.putExtra(SyncRoomForegroundService.EXTRA_ROOM_ID, roomId);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getContext().startForegroundService(intent);
        } else {
            getContext().startService(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void stopVoiceForegroundService(PluginCall call) {
        Intent intent = new Intent(getContext(), SyncRoomForegroundService.class);
        getContext().stopService(intent);
        call.resolve();
    }

    @PluginMethod
    public void destroy(PluginCall call) {
        isPlaying = false;
        currentTimeSec = 0.0;
        durationSec = 0.0;
        call.resolve();
    }
}
