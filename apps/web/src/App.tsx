import { useCallback, useEffect, useState } from "react";
import { applyTheme, loadTheme, type ThemeMode } from "./lib/api.js";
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

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  }, []);

  const handleEnterRoom = useCallback((roomId: string, nickname: string, pin?: string) => {
    window.history.pushState({}, "", `/room/${roomId}`);
    setRoute({ roomId, nickname, pin });
  }, []);

  const handleLeave = useCallback(() => {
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
