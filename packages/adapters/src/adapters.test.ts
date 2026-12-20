import { describe, it, expect } from "vitest";
import {
  extractYouTubeVideoId,
  convertSrtToVtt,
  checkDurationMismatch,
  detectCodecWarning,
  isSupportedSubtitleFileName,
  YouTubeAdapter,
} from "./index.js";

describe("@syncroom/adapters", () => {
  it("extracts YouTube video IDs from supported URL formats", () => {
    expect(extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?t=42")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeVideoId("https://www.youtube.com/shorts/abc123DEF45")).toBe("abc123DEF45");
    expect(extractYouTubeVideoId("https://www.youtube.com/embed/xyz987UVW12")).toBe("xyz987UVW12");
    expect(extractYouTubeVideoId("https://vimeo.com/123456")).toBeNull();
  });

  it("YouTubeAdapter.canHandle recognizes YouTube URLs only", () => {
    const adapter = new YouTubeAdapter();
    expect(adapter.canHandle("https://youtu.be/dQw4w9WgXcQ")).toBe(true);
    expect(adapter.canHandle("https://example.com/video.mp4")).toBe(false);
  });

  it("converts SRT subtitle content to WebVTT", () => {
    const srt = `1
00:00:01,500 --> 00:00:04,250
Halo dari SyncRoom!

2
00:00:05,000 --> 00:00:07,000
Subtitle tersinkron.`;
    const vtt = convertSrtToVtt(srt);
    expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
    expect(vtt).toContain("00:00:01.500 --> 00:00:04.250");
    expect(vtt).toContain("Halo dari SyncRoom!");
  });

  it("keeps existing WebVTT content intact", () => {
    const existing = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nSudah VTT";
    expect(convertSrtToVtt(existing)).toBe(existing + "\n");
  });

  it("flags duration mismatch beyond 3 seconds", () => {
    expect(checkDurationMismatch(100, 102.5)).toBe(false);
    expect(checkDurationMismatch(100, 103.5)).toBe(true);
    expect(checkDurationMismatch(0, 100)).toBe(false);
  });

  it("warns on MKV/AVI containers and validates subtitle extensions", () => {
    expect(detectCodecWarning("film.mkv")).not.toBeNull();
    expect(detectCodecWarning("film.mp4")).toBeNull();
    expect(isSupportedSubtitleFileName("sub.srt")).toBe(true);
    expect(isSupportedSubtitleFileName("sub.VTT")).toBe(true);
    expect(isSupportedSubtitleFileName("sub.txt")).toBe(false);
  });
});
