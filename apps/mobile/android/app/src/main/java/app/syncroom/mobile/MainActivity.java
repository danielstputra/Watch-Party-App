package app.syncroom.mobile;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;

import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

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

    private void dispatchJsWithRetry(final String js) {
        runOnUiThread(() -> {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().evaluateJavascript(js, null);
                // Retry once shortly after in case WebView SPA hasn't mounted on cold start
                getBridge().getWebView().postDelayed(() -> {
                    if (getBridge() != null && getBridge().getWebView() != null) {
                        getBridge().getWebView().evaluateJavascript(js, null);
                    }
                }, 900);
            }
        });
    }

    private void dispatchDeepLink(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();

        // Handle Android Share Sheet ("Share -> LDR Room" from YouTube app, Chrome, etc.)
        if (Intent.ACTION_SEND.equals(action) && "text/plain".equals(intent.getType())) {
            String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            if (sharedText != null && !sharedText.trim().isEmpty()) {
                final String qText = JSONObject.quote(sharedText);
                final String qSubj = JSONObject.quote(subject != null ? subject : "");
                final String js = "window.__LDR_PENDING_SHARED_MEDIA__ = { text: " + qText
                        + ", subject: " + qSubj + " };"
                        + "window.dispatchEvent(new CustomEvent('ldr-shared-media', { detail: { text: "
                        + qText + ", subject: " + qSubj + " } }));";
                dispatchJsWithRetry(js);
            }
            return;
        }

        Uri data = intent.getData();
        if (!Intent.ACTION_VIEW.equals(action) || data == null) return;

        final String urlStr = data.toString();
        final String quotedUrl = JSONObject.quote(urlStr);

        // Handle Google OAuth return deep link (ldrroom://oauth/youtube#access_token=...)
        if ("ldrroom".equalsIgnoreCase(data.getScheme()) && "oauth".equalsIgnoreCase(data.getHost())) {
            final String js = "window.__LDR_PENDING_YT_OAUTH__ = " + quotedUrl
                    + "; window.dispatchEvent(new CustomEvent('ldr-youtube-oauth', { detail: { url: "
                    + quotedUrl + " } }));";
            dispatchJsWithRetry(js);
            return;
        }

        final String js = "window.__LDR_PENDING_DEEP_LINK__ = " + quotedUrl
                + "; window.dispatchEvent(new CustomEvent('ldr-deep-link', { detail: { url: "
                + quotedUrl + " } }));";
        dispatchJsWithRetry(js);
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SyncRoomPlayerPlugin.class);
        super.onCreate(savedInstanceState);
        dispatchDeepLink(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        dispatchDeepLink(intent);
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
