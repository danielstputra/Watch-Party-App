import { describe, expect, it } from "vitest";
import {
  buildYouTubeOAuthUrl,
  extractSharedUrl,
  parseOAuthTokenFromUrlOrHash,
} from "./youtube-integration.js";

describe("youtube-integration", () => {
  it("extracts YouTube URL from Android share text", () => {
    expect(extractSharedUrl("Nonton ini seru https://youtu.be/dQw4w9WgXcQ?si=abc")).toBe(
      "https://youtu.be/dQw4w9WgXcQ?si=abc"
    );
    expect(extractSharedUrl("Cek video: https://www.youtube.com/watch?v=jNQXAC9IVRw.")).toBe(
      "https://www.youtube.com/watch?v=jNQXAC9IVRw"
    );
    expect(extractSharedUrl("tanpa tautan sama sekali")).toBeNull();
  });

  it("parses OAuth access token from callback hash or deep link", () => {
    const session = parseOAuthTokenFromUrlOrHash(
      "ldrroom://oauth/youtube#access_token=ya29.test_token&token_type=Bearer&expires_in=3600"
    );
    expect(session?.accessToken).toBe("ya29.test_token");
    expect((session?.expiresAt ?? 0) > Date.now()).toBe(true);
    expect(parseOAuthTokenFromUrlOrHash("https://example.com/oauth/youtube#error=access_denied")).toBeNull();
  });

  it("builds Google OAuth URL with readonly YouTube scope", () => {
    const url = buildYouTubeOAuthUrl({
      clientId: "123.apps.googleusercontent.com",
      redirectUri: "https://example.com/oauth/youtube",
    });
    expect(url).toContain("response_type=token");
    expect(url).toContain("youtube.readonly");
    expect(url).toContain("client_id=123.apps.googleusercontent.com");
  });
});
