package app.syncroom.mobile

import android.app.PictureInPictureParams
import android.content.Intent
import android.os.Build
import android.util.Rational
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Capacitor native bridge for SyncRoom Android.
 * Ready to bind Media3 ExoPlayer instance for MKV/HEVC/AC3 playback, PiP,
 * and Foreground Service voice chat lifecycle.
 */
@CapacitorPlugin(name = "SyncRoomPlayer")
class SyncRoomPlayerPlugin : Plugin() {

    private var currentTimeSec: Double = 0.0
    private var durationSec: Double = 0.0
    private var isPlaying: Boolean = false
    private var playbackRate: Double = 1.0

    @PluginMethod
    fun loadLocalUri(call: PluginCall) {
        val uri = call.getString("uri")
        if (uri.isNullOrBlank()) {
            call.reject("URI video lokal wajib diisi.")
            return
        }
        val ret = JSObject()
        ret.put("durationSec", durationSec)
        call.resolve(ret)
    }

    @PluginMethod
    fun play(call: PluginCall) {
        isPlaying = true
        call.resolve()
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        isPlaying = false
        call.resolve()
    }

    @PluginMethod
    fun seek(call: PluginCall) {
        currentTimeSec = (call.getDouble("seconds") ?: 0.0).coerceAtLeast(0.0)
        call.resolve()
    }

    @PluginMethod
    fun setPlaybackRate(call: PluginCall) {
        playbackRate = (call.getDouble("rate") ?: 1.0).coerceIn(0.5, 2.0)
        call.resolve()
    }

    @PluginMethod
    fun setMuted(call: PluginCall) {
        call.resolve()
    }

    @PluginMethod
    fun setVolume(call: PluginCall) {
        call.resolve()
    }

    @PluginMethod
    fun setSubtitleTrack(call: PluginCall) {
        call.resolve()
    }

    @PluginMethod
    fun getSnapshot(call: PluginCall) {
        val ret = JSObject()
        ret.put("currentTimeSec", currentTimeSec)
        ret.put("durationSec", durationSec)
        ret.put("isPlaying", isPlaying)
        ret.put("playbackRate", playbackRate)
        call.resolve(ret)
    }

    @PluginMethod
    fun enterPictureInPicture(call: PluginCall) {
        val activity = activity ?: run {
            call.resolve(JSObject().put("entered", false))
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val params = PictureInPictureParams.Builder()
                .setAspectRatio(Rational(16, 9))
                .build()
            val entered = activity.enterPictureInPictureMode(params)
            call.resolve(JSObject().put("entered", entered))
        } else {
            call.resolve(JSObject().put("entered", false))
        }
    }

    @PluginMethod
    fun startVoiceForegroundService(call: PluginCall) {
        val roomId = call.getString("roomId") ?: ""
        val intent = Intent(context, SyncRoomForegroundService::class.java).apply {
            putExtra(SyncRoomForegroundService.EXTRA_ROOM_ID, roomId)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent)
        } else {
            context.startService(intent)
        }
        call.resolve()
    }

    @PluginMethod
    fun stopVoiceForegroundService(call: PluginCall) {
        val intent = Intent(context, SyncRoomForegroundService::class.java)
        context.stopService(intent)
        call.resolve()
    }

    @PluginMethod
    fun destroy(call: PluginCall) {
        isPlaying = false
        currentTimeSec = 0.0
        durationSec = 0.0
        call.resolve()
    }
}
