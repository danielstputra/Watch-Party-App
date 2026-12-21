import { isAndroidNativeApp } from "./standalone-host.js";

export type ShareMode = "url" | "id" | "qr";
export type SharePlatform = "whatsapp" | "instagram" | "facebook" | "telegram" | "x" | "more";

const ANDROID_PACKAGES: Partial<Record<SharePlatform, string>> = {
  whatsapp: "com.whatsapp",
  instagram: "com.instagram.android",
  facebook: "com.facebook.katana",
  telegram: "org.telegram.messenger",
  x: "com.twitter.android",
};

interface NativeSharePlugin {
  shareContent?: (opts: {
    text?: string;
    title?: string;
    imageBase64?: string;
    filename?: string;
    packageName?: string;
  }) => Promise<{ shared: boolean; targeted?: boolean; error?: string }>;
}

function getNativeSharePlugin(): NativeSharePlugin | null {
  if (!isAndroidNativeApp()) return null;
  const cap = (
    window as unknown as {
      Capacitor?: { Plugins?: { SyncRoomPlayer?: NativeSharePlugin } };
    }
  ).Capacitor;
  return cap?.Plugins?.SyncRoomPlayer ?? null;
}

export function buildShareMessage(params: {
  mode: ShareMode;
  roomId: string;
  shareUrl: string;
  hasPin: boolean;
}): string {
  const pinNote = params.hasPin ? "\n(Ruang ini memakai PIN — tanyakan PIN ke host)" : "";
  if (params.mode === "id") {
    return (
      `Ayo nonton bareng di LDR Room!\n` +
      `ID Ruang: ${params.roomId}${pinNote}\n\n` +
      `Buka aplikasi LDR Room → tab Gabung Ruang → masukkan ID di atas.`
    );
  }
  if (params.mode === "qr") {
    return (
      `Ayo nonton bareng di LDR Room!\n` +
      `Scan QR Code ini di aplikasi LDR Room atau ketuk tautan:\n` +
      `${params.shareUrl}\n` +
      `ID Ruang: ${params.roomId}${pinNote}`
    );
  }
  return (
    `Ayo nonton bareng di LDR Room!\n` +
    `Ketuk tautan untuk langsung bergabung:\n` +
    `${params.shareUrl}\n` +
    `ID Ruang: ${params.roomId}${pinNote}`
  );
}

/**
 * Generates a branded PNG invitation card containing the QR code, room ID,
 * and share URL so it looks clean when shared to WhatsApp, Instagram Stories,
 * Facebook, or Telegram.
 */
export function renderQrShareCardDataUrl(params: {
  qrCanvas: HTMLCanvasElement;
  roomId: string;
  shareUrl: string;
  hasPin: boolean;
}): string {
  const width = 600;
  const height = 760;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return params.qrCanvas.toDataURL("image/png");

  // Background
  ctx.fillStyle = "#0F1115";
  ctx.fillRect(0, 0, width, height);

  // Subtle card frame
  ctx.strokeStyle = "#2B313F";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(24, 24, width - 48, height - 48, 28);
  ctx.fillStyle = "#171A21";
  ctx.fill();
  ctx.stroke();

  // Accent header strip
  ctx.fillStyle = "#E5A93B";
  ctx.font = "700 32px Inter, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("LDR Room", width / 2, 92);

  ctx.fillStyle = "#A1A8B8";
  ctx.font = "500 20px Inter, system-ui, sans-serif";
  ctx.fillText("Ayo nonton bareng!", width / 2, 128);

  // White QR plate
  const qrBoxSize = 360;
  const qrBoxX = (width - qrBoxSize) / 2;
  const qrBoxY = 162;
  ctx.fillStyle = "#FFFFFF";
  ctx.beginPath();
  ctx.roundRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 20);
  ctx.fill();

  const innerPad = 24;
  ctx.drawImage(
    params.qrCanvas,
    qrBoxX + innerPad,
    qrBoxY + innerPad,
    qrBoxSize - innerPad * 2,
    qrBoxSize - innerPad * 2
  );

  // Room ID pill
  ctx.fillStyle = "#0B0D12";
  ctx.strokeStyle = "#3C4457";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(110, 554, width - 220, 62, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#7A8294";
  ctx.font = "600 13px Inter, system-ui, sans-serif";
  ctx.fillText("ID RUANG", width / 2, 577);

  ctx.fillStyle = "#E5A93B";
  ctx.font = "700 26px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText(params.roomId, width / 2, 606);

  // Share URL footer
  ctx.fillStyle = "#D1D5DB";
  ctx.font = "500 15px ui-monospace, SFMono-Regular, monospace";
  const shortUrl =
    params.shareUrl.length > 52 ? `${params.shareUrl.slice(0, 49)}...` : params.shareUrl;
  ctx.fillText(shortUrl, width / 2, 654);

  ctx.fillStyle = "#7A8294";
  ctx.font = "400 15px Inter, system-ui, sans-serif";
  ctx.fillText(
    params.hasPin
      ? "Scan QR di aplikasi LDR Room · Membutuhkan PIN"
      : "Scan QR atau buka tautan di aplikasi LDR Room",
    width / 2,
    690
  );

  return canvas.toDataURL("image/png");
}

function dataUrlToFile(dataUrl: string, filename: string): File | null {
  try {
    const parts = dataUrl.split(",");
    if (parts.length < 2) return null;
    const binary = atob(parts[1] ?? "");
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], filename, { type: "image/png" });
  } catch {
    return null;
  }
}

export async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "true");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export async function shareRoomToPlatform(params: {
  platform: SharePlatform;
  mode: ShareMode;
  roomId: string;
  shareUrl: string;
  hasPin: boolean;
  qrCardDataUrl?: string | null;
}): Promise<{ feedback: string }> {
  const { platform, mode, roomId, shareUrl, hasPin, qrCardDataUrl } = params;
  const text = buildShareMessage({ mode, roomId, shareUrl, hasPin });
  const filename = `ldr-room-${roomId}.png`;
  const useQrImage = mode === "qr" && Boolean(qrCardDataUrl);

  // 1. Android APK native share (supports direct QR PNG sharing to WA/IG/FB/TG/X!)
  const nativePlugin = getNativeSharePlugin();
  if (nativePlugin?.shareContent) {
    const res = await nativePlugin.shareContent({
      text,
      title: `Bagikan LDR Room (${roomId})`,
      imageBase64: useQrImage ? (qrCardDataUrl ?? undefined) : undefined,
      filename,
      packageName: platform === "more" ? undefined : ANDROID_PACKAGES[platform],
    });
    if (res.shared) {
      return {
        feedback: useQrImage
          ? "Gambar QR siap dibagikan!"
          : platform === "instagram"
            ? "Membuka Instagram..."
            : "Membuka dialog berbagi...",
      };
    }
  }

  // 2. Web Share API (best experience on mobile browsers, supports PNG files!)
  if (platform === "more" && typeof navigator.share === "function") {
    try {
      if (useQrImage && qrCardDataUrl) {
        const file = dataUrlToFile(qrCardDataUrl, filename);
        if (file && navigator.canShare?.({ files: [file] })) {
          await navigator.share({ title: `LDR Room · ${roomId}`, text, files: [file] });
          return { feedback: "Gambar QR berhasil dibagikan." };
        }
      }
      await navigator.share({ title: `LDR Room · ${roomId}`, text, url: shareUrl });
      return { feedback: "Undangan berhasil dibagikan." };
    } catch {
      // User cancelled or share failed; fall through to copy
    }
  }

  // 3. Direct web share URLs per platform
  if (platform === "whatsapp") {
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    return {
      feedback: useQrImage
        ? "Membuka WhatsApp. Anda juga bisa mengunduh gambar QR untuk dikirim."
        : "Membuka WhatsApp...",
    };
  }
  if (platform === "telegram") {
    const tgText =
      mode === "id"
        ? text
        : `Ayo nonton bareng di LDR Room! ID: ${roomId}${hasPin ? " (Pakai PIN)" : ""}`;
    const tgUrl =
      mode === "id"
        ? `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(text)}`
        : `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(tgText)}`;
    window.open(tgUrl, "_blank", "noopener,noreferrer");
    return { feedback: "Membuka Telegram..." };
  }
  if (platform === "facebook") {
    await copyTextSafely(text);
    window.open(
      `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}&quote=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer"
    );
    return { feedback: "Membuka Facebook (pesan undangan juga sudah disalin)." };
  }
  if (platform === "x") {
    window.open(
      `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer"
    );
    return { feedback: "Membuka X..." };
  }
  if (platform === "instagram") {
    const copied = await copyTextSafely(text);
    if (useQrImage && qrCardDataUrl) {
      downloadDataUrl(qrCardDataUrl, filename);
      return {
        feedback: "Gambar QR diunduh & teks disalin — siap diunggah ke Instagram Story/DM!",
      };
    }
    window.open("https://www.instagram.com/", "_blank", "noopener,noreferrer");
    return {
      feedback: copied
        ? "Undangan disalin! Tempel di DM atau Story Instagram."
        : "Membuka Instagram...",
    };
  }

  // Fallback for "more" on desktop browsers without Web Share API
  const copied = await copyTextSafely(text);
  return {
    feedback: copied
      ? "Pesan undangan disalin ke clipboard — siap ditempel di mana saja."
      : "Gagal menyalin otomatis. Gunakan tombol Salin.",
  };
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
