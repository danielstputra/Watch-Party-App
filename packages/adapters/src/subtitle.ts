export const MAX_SUBTITLE_SIZE_BYTES = 512 * 1024; // 512 KB

/**
 * Converts SRT subtitle text into standard WebVTT format on the client side.
 */
export function convertSrtToVtt(rawContent: string): string {
  const normalized = rawContent.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();

  if (normalized.startsWith("WEBVTT")) {
    return normalized + "\n";
  }

  // Convert SRT timestamp commas (00:01:23,456) to WebVTT dots (00:01:23.456)
  const body = normalized.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    "$1.$2 --> $3.$4"
  );

  return `WEBVTT\n\n${body}\n`;
}

export function isSubtitleWithinLimit(content: string): boolean {
  return new TextEncoder().encode(content).byteLength <= MAX_SUBTITLE_SIZE_BYTES;
}

export function isSupportedSubtitleFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith(".srt") || lower.endsWith(".vtt");
}
