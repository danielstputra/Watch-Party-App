package app.syncroom.mobile;

import android.content.Context;
import android.os.Build;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Runs the embedded Rust signaling server (libsyncroom_server.so) and the official
 * Cloudflare Quick Tunnel binary (libcloudflared.so) directly from Android's
 * nativeLibraryDir without requiring root.
 */
public final class StandaloneHostManager {
    private static final int LOCAL_PORT = 3001;
    private static final Pattern TRYCLOUDFLARE_RE =
            Pattern.compile("https://([a-z0-9-]+)\\.trycloudflare\\.com(?![a-z0-9.-])", Pattern.CASE_INSENSITIVE);
    private static final java.util.Set<String> RESERVED_SUBDOMAINS = new java.util.HashSet<>(
            java.util.Arrays.asList(
                    "api", "www", "update", "developers", "argotunnel",
                    "docs", "login", "dash", "billing", "support", "status"
            )
    );

    static String extractValidTunnelUrl(String line) {
        if (line == null || line.isEmpty()) return null;
        Matcher m = TRYCLOUDFLARE_RE.matcher(line);
        while (m.find()) {
            String sub = m.group(1);
            if (sub != null && !RESERVED_SUBDOMAINS.contains(sub.toLowerCase(java.util.Locale.ROOT))) {
                return m.group(0);
            }
        }
        return null;
    }

    private static final Object LOCK = new Object();
    private static Process serverProcess = null;
    private static Process tunnelProcess = null;
    private static volatile String activePublicUrl = null;

    private StandaloneHostManager() {}

    public static final class StartResult {
        public final boolean started;
        public final String publicUrl;
        public final String localUrl;
        public final String error;

        public StartResult(boolean started, String publicUrl, String localUrl, String error) {
            this.started = started;
            this.publicUrl = publicUrl;
            this.localUrl = localUrl;
            this.error = error;
        }
    }

    public static boolean isRunning() {
        synchronized (LOCK) {
            return isAlive(serverProcess) && isAlive(tunnelProcess) && activePublicUrl != null;
        }
    }

    public static String getActivePublicUrl() {
        return activePublicUrl;
    }

    public static StartResult start(Context context) {
        synchronized (LOCK) {
            if (isAlive(serverProcess) && isAlive(tunnelProcess) && activePublicUrl != null) {
                return new StartResult(true, activePublicUrl, "http://127.0.0.1:" + LOCAL_PORT, null);
            }
            stopLocked();

            String nativeDir = context.getApplicationInfo().nativeLibraryDir;
            File serverBin = new File(nativeDir, "libsyncroom_server.so");
            File cloudflaredBin = new File(nativeDir, "libcloudflared.so");

            if (!serverBin.exists() || !cloudflaredBin.exists()) {
                return new StartResult(
                        false,
                        null,
                        null,
                        "Engine standalone ARM64 tidak ditemukan di paket APK ini. Gunakan APK rilis resmi terbaru."
                );
            }

            try {
                // 1. Start embedded Rust signaling server on 127.0.0.1:3001
                ProcessBuilder serverPb = new ProcessBuilder(serverBin.getAbsolutePath());
                serverPb.environment().put("PORT", String.valueOf(LOCAL_PORT));
                serverPb.environment().put("RUST_LOG", "warn");
                serverPb.redirectErrorStream(true);
                serverProcess = serverPb.start();
                drainSilently(serverProcess);

                if (!waitForLocalHealth(6000)) {
                    stopLocked();
                    return new StartResult(false, null, null, "Server lokal di HP gagal menyala.");
                }

                // 2. Start Cloudflare Quick Tunnel pointing to 127.0.0.1:3001
                // Use http2 protocol so mobile 4G/5G networks that throttle UDP/QUIC connect reliably.
                ProcessBuilder cfPb = new ProcessBuilder(
                        cloudflaredBin.getAbsolutePath(),
                        "tunnel",
                        "--url",
                        "http://127.0.0.1:" + LOCAL_PORT,
                        "--no-autoupdate",
                        "--protocol",
                        "http2"
                );
                cfPb.environment().put("HOME", context.getFilesDir().getAbsolutePath());
                cfPb.redirectErrorStream(true);
                tunnelProcess = cfPb.start();

                CountDownLatch latch = new CountDownLatch(1);
                AtomicReference<String> foundUrl = new AtomicReference<>(null);
                AtomicReference<String> lastLine = new AtomicReference<>("");

                Process cfProc = tunnelProcess;
                Thread reader = new Thread(() -> {
                    try (BufferedReader br = new BufferedReader(new InputStreamReader(cfProc.getInputStream()))) {
                        String line;
                        while ((line = br.readLine()) != null) {
                            lastLine.set(line);
                            if (foundUrl.get() == null) {
                                String candidate = extractValidTunnelUrl(line);
                                if (candidate != null) {
                                    foundUrl.set(candidate);
                                    latch.countDown();
                                }
                            }
                        }
                    } catch (Exception ignored) {
                        // Process closed
                    } finally {
                        latch.countDown();
                    }
                }, "ldr-cloudflared-reader");
                reader.setDaemon(true);
                reader.start();

                boolean ok = latch.await(25, TimeUnit.SECONDS);
                String url = foundUrl.get();
                if (!ok || url == null || url.isEmpty()) {
                    stopLocked();
                    String detail = lastLine.get();
                    return new StartResult(
                            false,
                            null,
                            null,
                            "Gagal membuat link trycloudflare.com. Pastikan internet aktif."
                                    + (detail != null && !detail.isEmpty() ? " (" + detail.substring(0, Math.min(80, detail.length())) + ")" : "")
                    );
                }

                activePublicUrl = url;
                return new StartResult(true, url, "http://127.0.0.1:" + LOCAL_PORT, null);
            } catch (Throwable e) {
                stopLocked();
                return new StartResult(false, null, null, "Gagal menjalankan engine tunnel: " + e.getMessage());
            }
        }
    }

    public static void stop() {
        synchronized (LOCK) {
            stopLocked();
        }
    }

    private static void stopLocked() {
        activePublicUrl = null;
        if (tunnelProcess != null) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    tunnelProcess.destroyForcibly();
                } else {
                    tunnelProcess.destroy();
                }
            } catch (Exception ignored) {}
            tunnelProcess = null;
        }
        if (serverProcess != null) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    serverProcess.destroyForcibly();
                } else {
                    serverProcess.destroy();
                }
            } catch (Exception ignored) {}
            serverProcess = null;
        }
    }

    private static boolean isAlive(Process p) {
        if (p == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return p.isAlive();
        }
        try {
            p.exitValue();
            return false;
        } catch (IllegalThreadStateException e) {
            return true;
        }
    }

    private static void drainSilently(Process p) {
        Thread t = new Thread(() -> {
            try (BufferedReader br = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                while (br.readLine() != null) {
                    // discard output so buffer never blocks
                }
            } catch (Exception ignored) {}
        }, "ldr-server-drain");
        t.setDaemon(true);
        t.start();
    }

    private static boolean waitForLocalHealth(long timeoutMs) {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            HttpURLConnection conn = null;
            try {
                URL url = new URL("http://127.0.0.1:" + LOCAL_PORT + "/health");
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(500);
                conn.setReadTimeout(500);
                if (conn.getResponseCode() == 200) {
                    return true;
                }
            } catch (Exception ignored) {
                // Keep retrying until deadline
            } finally {
                if (conn != null) conn.disconnect();
            }
            try {
                Thread.sleep(200);
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return false;
    }
}
