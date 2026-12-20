import { describe, it, expect } from "vitest";
import {
  extractYouTubeVideoId,
  extractVimeoVideoId,
  isDirectVideoUrl,
  isHlsUrl,
  convertSrtToVtt,
  checkDurationMismatch,
  detectCodecWarning,
  isSupportedSubtitleFileName,
  YouTubeAdapter,
  VimeoAdapter,
  DirectUrlAdapter,
  OPEN_MOVIES_CATALOG,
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

  it("extracts Vimeo IDs and recognizes Vimeo URLs only", () => {
    expect(extractVimeoVideoId("https://vimeo.com/123456789")).toBe("123456789");
    expect(extractVimeoVideoId("https://player.vimeo.com/video/987654321")).toBe("987654321");
    expect(extractVimeoVideoId("https://youtu.be/dQw4w9WgXcQ")).toBeNull();

    const adapter = new VimeoAdapter();
    expect(adapter.canHandle("https://vimeo.com/123456789")).toBe(true);
    expect(adapter.canHandle("https://example.com/file.mp4")).toBe(false);
  });

  it("recognizes Direct Video and HLS (.m3u8) URLs", () => {
    expect(isDirectVideoUrl("https://cdn.example.com/movie.mp4")).toBe(true);
    expect(isDirectVideoUrl("https://cdn.example.com/stream/index.m3u8?token=abc")).toBe(true);
    expect(isDirectVideoUrl("https://cdn.example.com/page.html")).toBe(false);
    expect(isHlsUrl("https://cdn.example.com/live/master.m3u8")).toBe(true);
    expect(isHlsUrl("https://cdn.example.com/video.mp4")).toBe(false);

    const adapter = new DirectUrlAdapter();
    expect(adapter.canHandle("https://cdn.example.com/video.webm")).toBe(true);
    expect(adapter.canHandle("https://vimeo.com/123456789")).toBe(false);
    expect(OPEN_MOVIES_CATALOG.length).toBeGreaterThanOrEqual(3);
  });
});
