package app.syncroom.mobile;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.os.Build;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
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
    private static String activeTurnSig = "";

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
        return start(context, "", "", "");
    }

    public static StartResult start(
            Context context, String turnUrls, String turnUser, String turnCred) {
        synchronized (LOCK) {
            String turnSig = (turnUrls == null ? "" : turnUrls) + "|" + (turnUser == null ? "" : turnUser)
                    + "|" + (turnCred == null ? "" : turnCred);
            if (isAlive(serverProcess) && isAlive(tunnelProcess) && activePublicUrl != null
                    && turnSig.equals(activeTurnSig)) {
                return new StartResult(true, activePublicUrl, "http://127.0.0.1:" + LOCAL_PORT, null);
            }
            stopLocked();
            activeTurnSig = turnSig;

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
                if (turnUrls != null && !turnUrls.trim().isEmpty()
                        && turnUser != null && !turnUser.trim().isEmpty()
                        && turnCred != null && !turnCred.trim().isEmpty()) {
                    serverPb.environment().put("TURN_URLS", turnUrls.trim());
                    serverPb.environment().put("TURN_USERNAME", turnUser.trim());
                    serverPb.environment().put("TURN_CREDENTIAL", turnCred.trim());
                }
                serverPb.redirectErrorStream(true);
                serverProcess = serverPb.start();
                drainSilently(serverProcess);

                if (!waitForLocalHealth(6000)) {
                    stopLocked();
                    return new StartResult(false, null, null, "Server lokal di HP gagal menyala.");
                }

                // 2. Prepare CA bundle + active Android DNS servers for unrooted cloudflared
                File caBundle = ensureCaBundle(context);
                String dnsServersCsv = collectDnsServersCsv(context);

                // Start Cloudflare Quick Tunnel pointing to 127.0.0.1:3001
                // Use http2 + IPv4 so mobile 4G/5G networks that throttle UDP/QUIC or break IPv6 connect reliably.
                ProcessBuilder cfPb = new ProcessBuilder(
                        cloudflaredBin.getAbsolutePath(),
                        "tunnel",
                        "--url",
                        "http://127.0.0.1:" + LOCAL_PORT,
                        "--no-autoupdate",
                        "--protocol",
                        "http2",
                        "--edge-ip-version",
                        "4"
                );
                cfPb.environment().put("HOME", context.getFilesDir().getAbsolutePath());
                cfPb.environment().put("GODEBUG", "netdns=go");
                cfPb.environment().put("LDR_DNS_SERVERS", dnsServersCsv);
                if (caBundle != null && caBundle.exists()) {
                    cfPb.environment().put("SSL_CERT_FILE", caBundle.getAbsolutePath());
                } else {
                    cfPb.environment().put("SSL_CERT_DIR", "/apex/com.android.conscrypt/cacerts:/system/etc/security/cacerts");
                }
                cfPb.redirectErrorStream(true);
                tunnelProcess = cfPb.start();

                CountDownLatch latch = new CountDownLatch(1);
                AtomicReference<String> foundUrl = new AtomicReference<>(null);
                AtomicReference<String> errorLine = new AtomicReference<>("");
                AtomicReference<String> lastLine = new AtomicReference<>("");

                Process cfProc = tunnelProcess;
                Thread reader = new Thread(() -> {
                    try (BufferedReader br = new BufferedReader(new InputStreamReader(cfProc.getInputStream()))) {
                        String line;
                        while ((line = br.readLine()) != null) {
                            lastLine.set(line);
                            String lower = line.toLowerCase(java.util.Locale.ROOT);
                            if (lower.contains("err ") || lower.contains("failed") || lower.contains("x509")
                                    || lower.contains("lookup ") || lower.contains("refused") || lower.contains("timeout")) {
                                errorLine.set(line);
                            }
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

                boolean ok = latch.await(30, TimeUnit.SECONDS);
                String url = foundUrl.get();
                if (!ok || url == null || url.isEmpty()) {
                    stopLocked();
                    String detail = !errorLine.get().isEmpty() ? errorLine.get() : lastLine.get();
                    if (detail != null && detail.length() > 260) {
                        detail = detail.substring(0, 260) + "...";
                    }
                    return new StartResult(
                            false,
                            null,
                            null,
                            "Gagal membuat link trycloudflare.com. Pastikan internet aktif."
                                    + (detail != null && !detail.isEmpty() ? " (" + detail + ")" : "")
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

    private static File ensureCaBundle(Context context) {
        File outFile = new File(context.getFilesDir(), "cacert.pem");
        if (outFile.exists() && outFile.length() > 10_000) {
            return outFile;
        }
        try (InputStream is = context.getAssets().open("cacert.pem");
             FileOutputStream fos = new FileOutputStream(outFile)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) > 0) {
                fos.write(buf, 0, n);
            }
            fos.flush();
            return outFile;
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String collectDnsServersCsv(Context context) {
        Set<String> servers = new LinkedHashSet<>();
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network active = cm.getActiveNetwork();
                if (active != null) {
                    LinkProperties lp = cm.getLinkProperties(active);
                    if (lp != null) {
                        List<InetAddress> dnsList = lp.getDnsServers();
                        for (InetAddress addr : dnsList) {
                            String host = addr.getHostAddress();
                            if (host != null && !host.isEmpty() && !addr.isLoopbackAddress()) {
                                servers.add(host);
                            }
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            // Fall back to public resolvers below
        }
        servers.add("1.1.1.1");
        servers.add("1.0.0.1");
        servers.add("8.8.8.8");
        servers.add("8.8.4.4");
        servers.add("9.9.9.9");
        return String.join(",", new ArrayList<>(servers));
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
