import { spawn } from "node:child_process";
import path from "node:path";

const rootDir = path.resolve(import.meta.dirname, "..");
const WEB_PORT = process.env.WEB_PORT ?? "5173";
const GIST_ID = process.env.TUNNEL_GIST_ID?.trim() ?? "";
const GIST_TOKEN = process.env.TUNNEL_GIST_TOKEN?.trim() ?? "";
const GIST_FILENAME = process.env.TUNNEL_GIST_FILENAME?.trim() || "server.json";

const isWin = process.platform === "win32";
const pnpmCmd = isWin ? "pnpm.cmd" : "pnpm";
const cloudflaredCmd = isWin ? "cloudflared.exe" : "cloudflared";

const children = [];
let shuttingDown = false;
let currentTunnelUrl = "";

function spawnManaged(name, cmd, args) {
  const proc = spawn(cmd, args, {
    cwd: rootDir,
    stdio: ["ignore", "pipe", "pipe"],
    shell: isWin,
  });
  children.push(proc);

  proc.stdout.on("data", (chunk) => {
    const text = chunk.toString();
    process.stdout.write(`[${name}] ${text}`);
  });
  proc.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    process.stderr.write(`[${name}] ${text}`);
  });
  proc.on("exit", (code) => {
    if (!shuttingDown) {
      process.stderr.write(`[${name}] exited with code ${code ?? "null"}\n`);
    }
  });
  return proc;
}

async function publishTunnelUrlToGist(url) {
  if (!GIST_ID || !GIST_TOKEN) return;
  try {
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(GIST_ID)}`, {
      method: "PATCH",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${GIST_TOKEN}`,
        "Content-Type": "application/json",
        "User-Agent": "LDR-Room-Tunnel-Sync",
      },
      body: JSON.stringify({
        files: {
          [GIST_FILENAME]: {
            content: JSON.stringify(
              {
                serverUrl: url,
                updatedAt: new Date().toISOString(),
              },
              null,
              2
            ),
          },
        },
      }),
    });
    if (res.ok) {
      process.stdout.write(`[tunnel-sync] Auto-discovery Gist (${GIST_ID}) berhasil diperbarui -> ${url}\n`);
    } else {
      process.stderr.write(`[tunnel-sync] Gagal update Gist (HTTP ${res.status}).\n`);
    }
  } catch (err) {
    process.stderr.write(
      `[tunnel-sync] Gagal mengirim URL ke Gist: ${err instanceof Error ? err.message : String(err)}\n`
    );
  }
}

const RESERVED_TRYCF_SUBDOMAINS = new Set([
  "api",
  "www",
  "update",
  "developers",
  "argotunnel",
  "docs",
  "login",
  "dash",
  "billing",
  "support",
  "status",
]);

function extractValidTunnelUrl(text) {
  const re = /https:\/\/([a-z0-9-]+)\.trycloudflare\.com(?![a-z0-9.-])/gi;
  let match;
  while ((match = re.exec(text)) !== null) {
    const sub = (match[1] ?? "").toLowerCase();
    if (sub && !RESERVED_TRYCF_SUBDOMAINS.has(sub)) {
      return match[0];
    }
  }
  return null;
}

function startCloudflared() {
  if (shuttingDown) return;
  const proc = spawn(
    cloudflaredCmd,
    ["tunnel", "--url", `http://localhost:${WEB_PORT}`, "--no-autoupdate"],
    {
      cwd: rootDir,
      stdio: ["ignore", "pipe", "pipe"],
      shell: isWin,
    }
  );
  children.push(proc);

  const handleOutput = (chunk) => {
    const text = chunk.toString();
    const validUrl = extractValidTunnelUrl(text);
    if (validUrl && validUrl !== currentTunnelUrl) {
      currentTunnelUrl = validUrl;
      process.stdout.write(
        `\n============================================================\n` +
          `  LDR Room Tunnel Aktif!\n` +
          `  URL Publik : ${currentTunnelUrl}\n` +
          `  Cara sambung APK:\n` +
          `   1) Scan QR / tempel link ruang dari host (otomatis simpan server)\n` +
          `   2) Atau masukkan URL di menu "Server" pada beranda APK\n` +
          `============================================================\n\n`
      );
      void publishTunnelUrlToGist(currentTunnelUrl);
    }
  };

  proc.stdout.on("data", handleOutput);
  proc.stderr.on("data", handleOutput);

  proc.on("exit", (code) => {
    if (shuttingDown) return;
    process.stderr.write(
      `[cloudflared] terputus (code ${code ?? "null"}), mencoba membuat tunnel baru dalam 3 detik...\n`
    );
    setTimeout(startCloudflared, 3000);
  });
}

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stdout.write("\nMenghentikan LDR Room server, web, dan Cloudflare Tunnel...\n");
  for (const proc of children) {
    try {
      proc.kill("SIGTERM");
    } catch {
      // Ignore already exited processes
    }
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

process.stdout.write("Menjalankan LDR Room Signaling Server, Web UI, dan Auto Cloudflare Tunnel...\n");
spawnManaged("server", pnpmCmd, ["--filter", "@syncroom/server", "dev"]);
spawnManaged("web", pnpmCmd, ["--filter", "@syncroom/web", "dev"]);
setTimeout(startCloudflared, 2000);
