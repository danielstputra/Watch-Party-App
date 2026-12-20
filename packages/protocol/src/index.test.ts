import { describe, it, expect } from "vitest";
import {
  ClientMessageSchema,
  ServerMessageSchema,
  MAX_SUBTITLE_BYTES,
  safeParseClientMessage,
  safeParseServerMessage,
  sanitizeText,
} from "./index.js";

describe("@syncroom/protocol", () => {
  it("validates a valid JOIN_ROOM message with PIN", () => {
    const res = ClientMessageSchema.safeParse({
      type: "JOIN_ROOM",
      roomId: "abc1234567",
      nickname: "Raka",
      pin: "1234",
    });
    expect(res.success).toBe(true);
  });

  it("rejects JOIN_ROOM with invalid PIN format", () => {
    const res = ClientMessageSchema.safeParse({
      type: "JOIN_ROOM",
      roomId: "abc1234567",
      nickname: "Raka",
      pin: "12",
    });
    expect(res.success).toBe(false);
  });

  it("rejects subtitle payload exceeding 512 KB", () => {
    const oversized = "WEBVTT\n\n" + "a".repeat(MAX_SUBTITLE_BYTES + 10);
    const res = ClientMessageSchema.safeParse({
      type: "SUBTITLE_SHARE",
      label: "Big.vtt",
      vttContent: oversized,
    });
    expect(res.success).toBe(false);
  });

  it("accepts valid subtitle payload within 512 KB", () => {
    const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHalo dunia\n";
    const res = ClientMessageSchema.safeParse({
      type: "SUBTITLE_SHARE",
      label: "Indo.vtt",
      vttContent: vtt,
    });
    expect(res.success).toBe(true);
  });

  it("handles malformed JSON safely", () => {
    const clientRes = safeParseClientMessage("{invalid json");
    expect(clientRes.ok).toBe(false);
    const serverRes = safeParseServerMessage("not-json");
    expect(serverRes.ok).toBe(false);
  });

  it("validates SYNC_STATE server message", () => {
    const res = ServerMessageSchema.safeParse({
      type: "SYNC_STATE",
      version: 10,
      media: {
        adapter: "youtube",
        mediaId: "dQw4w9WgXcQ",
        durationSec: 212,
      },
      playback: {
        isPlaying: true,
        anchorMediaTime: 42.5,
        anchorServerTs: 1766239000500,
        playbackRate: 1.0,
      },
      settings: {
        controlMode: "host-only",
        waitForBuffering: true,
        hasPin: false,
      },
      subtitle: null,
    });
    expect(res.success).toBe(true);
  });

  it("sanitizes XSS characters in text", () => {
    expect(sanitizeText('<script>alert("x")</script>')).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"
    );
  });
});
