package app.syncroom.mobile;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static volatile boolean pipEnabled = false;

    public static void setPipEnabled(boolean enabled, Activity activity) {
        pipEnabled = enabled;
        if (activity == null) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            activity.runOnUiThread(() -> {
                try {
                    PictureInPictureParams params = new PictureInPictureParams.Builder()
                            .setAspectRatio(new Rational(16, 9))
                            .setAutoEnterEnabled(enabled)
                            .build();
                    activity.setPictureInPictureParams(params);
                } catch (Exception ignored) {
                    // Ignore unsupported PiP state
                }
            });
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SyncRoomPlayerPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (!pipEnabled || Build.VERSION.SDK_INT < Build.VERSION_CODES.O || isInPictureInPictureMode()) {
            return;
        }
        try {
            PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(16, 9));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                builder.setAutoEnterEnabled(true);
            }
            enterPictureInPictureMode(builder.build());
        } catch (Exception ignored) {
            // Device may block PiP if user disabled it in system settings
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (getBridge() != null && getBridge().getWebView() != null) {
            final String js = "window.dispatchEvent(new CustomEvent('ldr-pip-change', { detail: { inPip: "
                    + isInPictureInPictureMode + " } }));";
            runOnUiThread(() -> getBridge().getWebView().evaluateJavascript(js, null));
        }
    }

    @Override
    public void onDestroy() {
        StandaloneHostManager.stop();
        super.onDestroy();
    }
}
