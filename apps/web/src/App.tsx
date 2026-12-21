import { useCallback, useEffect, useState } from "react";
import {
  applyTheme,
  clearLastRoomSession,
  clearPublicShareUrl,
  fetchRoomInfoApi,
  loadLastRoomSession,
  loadNickname,
  loadTheme,
  parseRoomDeepLink,
  saveLastRoomSession,
  saveServerUrl,
  type ThemeMode,
} from "./lib/api.js";
import { UpdateModal } from "./components/UpdateModal.js";
import { PullToRefresh } from "./components/PullToRefresh.js";
import { LandingPage } from "./pages/LandingPage.js";
import { RoomPage } from "./pages/RoomPage.js";

interface RouteState {
  roomId: string | null;
  nickname?: string;
  pin?: string;
}

function parseLocationRoomId(): string | null {
  const match = window.location.pathname.match(/^\/room\/([a-zA-Z0-9_-]+)/);
  return match?.[1] ?? null;
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());
  const [route, setRoute] = useState<RouteState>(() => ({
    roomId: parseLocationRoomId(),
  }));

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const onPopState = () => {
      setRoute({ roomId: parseLocationRoomId() });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Handle incoming Android App Links / custom scheme deep links (cold & warm start)
  useEffect(() => {
    const applyDeepLink = (rawUrl: string) => {
      const parsed = parseRoomDeepLink(rawUrl);
      if (!parsed) return;
      if (parsed.serverOrigin) {
        clearPublicShareUrl();
        saveServerUrl(parsed.serverOrigin);
      }
      const savedNick = loadNickname();
      if (savedNick) {
        saveLastRoomSession({
          roomId: parsed.roomId,
          nickname: savedNick,
          pin: parsed.pin,
        });
      }
      window.history.replaceState({}, "", `/room/${parsed.roomId}`);
      setRoute({
        roomId: parsed.roomId,
        nickname: savedNick || undefined,
        pin: parsed.pin,
      });
    };

    const win = window as unknown as { __LDR_PENDING_DEEP_LINK__?: string };
    if (win.__LDR_PENDING_DEEP_LINK__) {
      const pending = win.__LDR_PENDING_DEEP_LINK__;
      win.__LDR_PENDING_DEEP_LINK__ = undefined;
      applyDeepLink(pending);
    }

    const onDeepLink = (e: Event) => {
      const detail = (e as CustomEvent<{ url?: string }>).detail;
      if (detail?.url) {
        win.__LDR_PENDING_DEEP_LINK__ = undefined;
        applyDeepLink(detail.url);
      }
    };
    window.addEventListener("ldr-deep-link", onDeepLink);
    return () => window.removeEventListener("ldr-deep-link", onDeepLink);
  }, []);

  // Auto-rejoin last active room when app is reopened, as long as the host hasn't ended it
  useEffect(() => {
    if (route.roomId) return;
    const saved = loadLastRoomSession();
    if (!saved) return;

    let cancelled = false;
    void fetchRoomInfoApi(saved.roomId)
      .then((info) => {
        if (cancelled) return;
        if (info.exists) {
          window.history.replaceState({}, "", `/room/${saved.roomId}`);
          setRoute({
            roomId: saved.roomId,
            nickname: saved.nickname,
            pin: saved.pin,
          });
        } else {
          clearLastRoomSession();
        }
      })
      .catch(() => {
        // Server temporarily unreachable; keep saved session for next retry
      });

    return () => {
      cancelled = true;
    };
  }, [route.roomId]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  }, []);

  const handleEnterRoom = useCallback((roomId: string, nickname: string, pin?: string) => {
    saveLastRoomSession({ roomId, nickname, pin });
    window.history.pushState({}, "", `/room/${roomId}`);
    setRoute({ roomId, nickname, pin });
  }, []);

  const handleLeave = useCallback(() => {
    clearLastRoomSession();
    window.history.pushState({}, "", "/");
    setRoute({ roomId: null });
  }, []);

  if (route.roomId) {
    return (
      <>
        <PullToRefresh />
        <RoomPage
          roomId={route.roomId}
          initialNickname={route.nickname}
          initialPin={route.pin}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onLeave={handleLeave}
        />
        <UpdateModal />
      </>
    );
  }

  return (
    <>
      <PullToRefresh />
      <LandingPage
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onEnterRoom={handleEnterRoom}
      />
      <UpdateModal />
    </>
  );
}
