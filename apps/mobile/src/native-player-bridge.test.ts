import { describe, it, expect, vi } from "vitest";
import {
  AndroidExoPlayerAdapter,
  isNativeAndroid,
  getNativePlayerPlugin,
  type SyncRoomPlayerPluginInterface,
} from "./native-player-bridge.js";

function createMockPlugin(): SyncRoomPlayerPluginInterface {
  return {
    loadLocalUri: vi.fn(async () => ({ durationSec: 120.5 })),
    play: vi.fn(async () => undefined),
    pause: vi.fn(async () => undefined),
    seek: vi.fn(async () => undefined),
    setPlaybackRate: vi.fn(async () => undefined),
    setMuted: vi.fn(async () => undefined),
    setVolume: vi.fn(async () => undefined),
    setSubtitleTrack: vi.fn(async () => undefined),
    getSnapshot: vi.fn(async () => ({
      currentTimeSec: 12,
      durationSec: 120.5,
      isPlaying: true,
      playbackRate: 1.0,
    })),
    enterPictureInPicture: vi.fn(async () => ({ entered: true })),
    startVoiceForegroundService: vi.fn(async () => undefined),
    stopVoiceForegroundService: vi.fn(async () => undefined),
    downloadAndInstallApk: vi.fn(async () => ({ started: true, needsPermission: false })),
    destroy: vi.fn(async () => undefined),
  };
}

describe("@syncroom/mobile", () => {
  it("reports non-native environment safely outside Capacitor Android", () => {
    expect(isNativeAndroid()).toBe(false);
    expect(getNativePlayerPlugin()).toBeNull();
  });

  it("AndroidExoPlayerAdapter recognizes MKV, MP4, content:// and rejects web URLs", () => {
    const adapter = new AndroidExoPlayerAdapter(createMockPlugin());
    expect(adapter.canHandle("content://media/external/video/media/42")).toBe(true);
    expect(adapter.canHandle("file:///sdcard/Movies/film.mkv")).toBe(true);
    expect(adapter.canHandle("film.mp4")).toBe(true);
    expect(adapter.canHandle("https://example.com/page")).toBe(false);
  });

  it("delegates play, pause, seek, and rate updates to native plugin", async () => {
    const plugin = createMockPlugin();
    const adapter = new AndroidExoPlayerAdapter(plugin, "content://video/1");
    const events: string[] = [];
    adapter.onStateChange((e) => events.push(e.type));

    await adapter.mount({} as HTMLElement);
    expect(adapter.getDuration()).toBe(120.5);

    await adapter.play();
    await adapter.seek(45);
    adapter.setPlaybackRate(1.05);
    await adapter.pause();

    expect(plugin.play).toHaveBeenCalledTimes(1);
    expect(plugin.seek).toHaveBeenCalledWith({ seconds: 45 });
    expect(plugin.setPlaybackRate).toHaveBeenCalledWith({ rate: 1.05 });
    expect(plugin.pause).toHaveBeenCalledTimes(1);
    expect(events).toContain("ready");
    expect(events).toContain("seeked");

    adapter.destroy();
    expect(plugin.destroy).toHaveBeenCalledTimes(1);
  });
});
