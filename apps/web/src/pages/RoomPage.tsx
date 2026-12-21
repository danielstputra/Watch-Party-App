import React, { useEffect, useRef, useState } from "react";
import {
  ALLOWED_REACTIONS,
  type ReactionEmoji,
} from "@syncroom/protocol";
import {
  DirectUrlAdapter,
  LocalFileAdapter,
  VimeoAdapter,
  YouTubeAdapter,
  checkDurationMismatch,
  computeLocalFileFingerprint,
  convertSrtToVtt,
  detectCodecWarning,
  extractVimeoVideoId,
  extractYouTubeVideoId,
  isDirectVideoUrl,
  isHlsUrl,
  isSubtitleWithinLimit,
  isSupportedSubtitleFileName,
  type MediaAdapter,
} from "@syncroom/adapters";
import { formatTimecode } from "@syncroom/sync-engine";
import { Button, ConnectedTabs, FloatingReactions, Modal, ToggleSwitch } from "@syncroom/ui";
import {
  CAM_OVERLAY_MIN_WIDTH,
  CAM_OVERLAY_PRESETS,
  useRoomStore,
} from "../store/useRoomStore.js";
import {
  clearLastRoomSession,
  clearPublicShareUrl,
  fetchMediaTitleApi,
  fetchRoomInfoApi,
  getShareBaseUrl,
  loadHostToken,
  loadNickname,
  saveLastRoomSession,
  saveNickname,
  type ThemeMode,
} from "../lib/api.js";
import { stopNativeStandaloneHost } from "../lib/standalone-host.js";
import { ShareModal } from "../components/ShareModal.js";
import { isNativeAndroidApp, requestManualUpdateCheck } from "../components/UpdateModal.js";
import { APP_VERSION } from "@syncroom/protocol";
import { ThemeToggle } from "../components/ThemeToggle.js";
import { BrandLogo } from "../components/BrandLogo.js";
import { ContentSafetyOverlay } from "../components/ContentSafetyOverlay.js";
import { YouTubeBrowserPanel } from "../components/YouTubeBrowserPanel.js";
import {
  clearPendingSharedMedia,
  loadPendingSharedMedia,
  type PendingSharedMedia,
  type YouTubeVideoItem,
} from "../lib/youtube-integration.js";
import { isScreenShareSupported } from "../lib/screen-share.js";
import { analyzeMediaSafety } from "../lib/content-safety.js";
import { ScreenSafetyMonitor } from "../lib/screen-safety-monitor.js";
import { setAppOrientation } from "../lib/orientation.js";
import { setNativePipEnabled } from "../lib/pip.js";

export interface RoomPageProps {
  roomId: string;
  initialNickname?: string;
  initialPin?: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onLeave: () => void;
}

const CAM_OVERLAY_EDGE_PAD = 8;
const DRAG_THRESHOLD_PX = 6;
const CHAT_EMOJIS = [
  "😂", "❤️", "🥰", "😘", "😍", "🤣", "😊", "🥺",
  "😭", "🔥", "👏", "😮", "👍", "🍿", "🎬", "✨",
  "💕", "🫶", "🤗", "🌙", "😴", "🙏", "💯", "🎉",
] as const;

function FaceCamTile({
  stream,
  label,
  widthPx,
  mirrored = false,
  onExpand,
}: {
  stream: MediaStream;
  label: string;
  widthPx: number;
  mirrored?: boolean;
  onExpand: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.srcObject = stream;
    void ref.current.play().catch(() => undefined);
  }, [stream]);

  return (
    <button
      type="button"
      onClick={onExpand}
      style={{ width: `${widthPx}px` }}
      aria-label={`Perbesar kamera ${label}`}
      title="Geser untuk pindah posisi · Ketuk untuk layar penuh"
      className="sr-focus relative aspect-video rounded-[8px] overflow-hidden border border-[var(--border-strong)] bg-black shadow-lg cursor-grab active:cursor-grabbing text-left select-none"
    >
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        draggable={false}
        className={`w-full h-full object-cover pointer-events-none ${mirrored ? "-scale-x-100" : ""}`}
      />
      <span className="absolute bottom-1 left-1 max-w-[90%] truncate px-1.5 py-0.5 rounded bg-[var(--overlay-bg)] text-[10px] text-[#F3F4F6] pointer-events-none">
        {label}
      </span>
    </button>
  );
}

function ExpandedCamView({
  stream,
  label,
  mirrored = false,
  onClose,
}: {
  stream: MediaStream;
  label: string;
  mirrored?: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.srcObject = stream;
    void ref.current.play().catch(() => undefined);
  }, [stream]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="absolute inset-0 z-30 bg-black flex items-center justify-center">
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        onClick={onClose}
        className={`w-full h-full object-contain cursor-pointer ${mirrored ? "-scale-x-100" : ""}`}
      />
      <div className="sr-safe-top absolute top-3 left-3 px-3 py-1.5 rounded-[6px] bg-[var(--overlay-bg)] text-xs text-[#F3F4F6] border border-[var(--border-subtle)]">
        Kamera: {label}
      </div>
      <div className="sr-safe-top absolute top-3 right-3">
        <Button variant="secondary" size="sm" onClick={onClose}>
          Kembali ke Overlay
        </Button>
      </div>
    </div>
  );
}

export function RoomPage({
  roomId,
  initialNickname,
  initialPin,
  theme,
  onToggleTheme,
  onLeave,
}: RoomPageProps) {
  const {
    status,
    selfId,
    isHost,
    errorMessage,
    errorCode,
    roomEndedReason,
    participants,
    messages,
    reactions,
    typingUsers,
    unreadChatCount,
    media,
    playback,
    settings,
    subtitle,
    playlist,
    syncHealth,
    lastDriftMs,
    rttMs,
    screenSharerId,
    screenSharerName,
    screenStream,
    privacyBlurEnabled,
    ocrStatus,
    contentSafetyEnabled,
    contentSafetyAlert,
    inVoice,
    isMicMuted,
    isAnyoneSpeaking,
    autoDucking,
    inCam,
    localCamStream,
    remoteCamStreams,
    showCamOverlay,
    camOverlayWidth,
    connect,
    disconnect,
    sendControlPlay,
    sendControlPause,
    sendControlSeek,
    sendMedia,
    addToPlaylist,
    removeFromPlaylist,
    playPlaylistItem,
    playNextFromPlaylist,
    sendChat,
    sendTyping,
    setChatTabOpen,
    sendReaction,
    sendSettings,
    sendSubtitle,
    clearSubtitle,
    sendBuffering,
    sendLocalMediaStatus,
    startScreenShare,
    stopScreenShare,
    setPrivacyBlurEnabled,
    setContentSafetyEnabled,
    triggerContentSafetyAlert,
    dismissContentSafetyAlert,
    joinVoice,
    leaveVoice,
    toggleMicMute,
    setAutoDucking,
    startCam,
    stopCam,
    setShowCamOverlay,
    setCamOverlayWidth,
    endRoom,
    evaluateDrift,
    clearError,
  } = useRoomStore();

  // Pre-join gate state when arriving via direct shared link
  const [checkingRoom, setCheckingRoom] = useState(false);
  const [roomExists, setRoomExists] = useState<boolean | null>(null);
  const [roomHasPin, setRoomHasPin] = useState(false);
  const [joinName, setJoinName] = useState(() => initialNickname || loadNickname());
  const [joinPin, setJoinPin] = useState(() => initialPin ?? "");
  const [gateError, setGateError] = useState<string | null>(null);
  const [joinedAttempted, setJoinedAttempted] = useState(false);

  // Player & UI states
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const videoStageRef = useRef<HTMLDivElement>(null);
  const screenVideoRef = useRef<HTMLVideoElement>(null);
  const adapterRef = useRef<MediaAdapter | null>(null);
  const applyingRemoteRef = useRef(false);
  const localFileRef = useRef<File | null>(null);

  const [activeTab, setActiveTab] = useState<"chat" | "participants" | "media">("chat");
  const [chatInput, setChatInput] = useState("");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [mediaFeedback, setMediaFeedback] = useState<string | null>(null);
  const [resolvingMedia, setResolvingMedia] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [pendingShared, setPendingShared] = useState<PendingSharedMedia | null>(() =>
    loadPendingSharedMedia()
  );

  useEffect(() => {
    const syncPending = () => {
      const item = loadPendingSharedMedia();
      setPendingShared(item);
      if (item) {
        setYoutubeUrl(item.url);
        setActiveTab("media");
      }
    };
    if (loadPendingSharedMedia()) {
      syncPending();
    }
    window.addEventListener("ldr-pending-shared-media-updated", syncPending);
    return () => window.removeEventListener("ldr-pending-shared-media-updated", syncPending);
  }, []);
  const [codecWarning, setCodecWarning] = useState<string | null>(null);
  const [mismatchWarning, setMismatchWarning] = useState<string | null>(null);
  const [localReady, setLocalReady] = useState(false);
  const [localTime, setLocalTime] = useState(0);
  const [localDuration, setLocalDuration] = useState(0);
  const [showFloatingChat, setShowFloatingChat] = useState(true);
  const [overlayNow, setOverlayNow] = useState(() => Date.now());
  const OVERLAY_MSG_HOLD_MS = 5000;
  const OVERLAY_MSG_FADE_MS = 2000;
  const OVERLAY_MSG_TOTAL_MS = OVERLAY_MSG_HOLD_MS + OVERLAY_MSG_FADE_MS;

  useEffect(() => {
    if (!showFloatingChat) return;
    const hasRecent = messages.some(
      (m) => !m.isSystem && Date.now() - m.timestamp < OVERLAY_MSG_TOTAL_MS
    );
    if (!hasRecent) return;
    setOverlayNow(Date.now());
    const timer = window.setInterval(() => {
      setOverlayNow(Date.now());
    }, 350);
    return () => window.clearInterval(timer);
  }, [messages, showFloatingChat, OVERLAY_MSG_TOTAL_MS]);
  const [theaterMode, setTheaterMode] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(100);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const prevVolumeRef = useRef(100);
  const volumeTrackRef = useRef<HTMLDivElement>(null);
  const volumePopoverRef = useRef<HTMLDivElement>(null);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);
  const [expandedCamId, setExpandedCamId] = useState<string | null>(null);
  const [camPos, setCamPos] = useState<{ x: number; y: number } | null>(null);
  const [stageWidth, setStageWidth] = useState<number>(640);
  const camOverlayRef = useRef<HTMLDivElement>(null);
  const camDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const didDragCamRef = useRef(false);
  const lastPolledTimeRef = useRef<number | null>(null);
  const lastPolledAtRef = useRef<number>(Date.now());
  const [shareOpen, setShareOpen] = useState(false);
  const [endConfirmOpen, setEndConfirmOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [inPipMode, setInPipMode] = useState(false);
  const [isLandscapeLocked, setIsLandscapeLocked] = useState(false);
  const viewerSafetyMonitorRef = useRef<ScreenSafetyMonitor | null>(null);
  const [fullscreenChatOpen, setFullscreenChatOpen] = useState(false);
  const [fullscreenPlaylistOpen, setFullscreenPlaylistOpen] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const hudHideTimerRef = useRef<number | null>(null);
  const hudHoveredRef = useRef(false);
  const fullscreenChatEndRef = useRef<HTMLDivElement>(null);

  const clearHudHideTimer = () => {
    if (hudHideTimerRef.current !== null) {
      window.clearTimeout(hudHideTimerRef.current);
      hudHideTimerRef.current = null;
    }
  };

  const scheduleHudHide = () => {
    clearHudHideTimer();
    if (hudHoveredRef.current) return;
    hudHideTimerRef.current = window.setTimeout(() => {
      if (!hudHoveredRef.current) {
        setHudVisible(false);
      }
    }, 3000);
  };

  const revealHud = () => {
    setHudVisible(true);
    scheduleHudHide();
  };

  useEffect(() => {
    if (!isFullscreen) {
      clearHudHideTimer();
      setHudVisible(true);
      return;
    }
    if (fullscreenChatOpen || fullscreenPlaylistOpen) {
      clearHudHideTimer();
      setHudVisible(true);
      return;
    }
    setHudVisible(true);
    scheduleHudHide();
    return () => clearHudHideTimer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFullscreen, fullscreenChatOpen, fullscreenPlaylistOpen]);

  useEffect(() => {
    if (isFullscreen && unreadChatCount > 0) {
      revealHud();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unreadChatCount, isFullscreen]);

  const canControl = isHost || settings.controlMode === "democracy";
  const isSelfSharing = Boolean(screenSharerId && screenSharerId === selfId);
  const isScreenActive = Boolean(screenSharerId);
  const screenShareCapable = isScreenShareSupported();
  const bufferingUsers = participants.filter((p) => p.isBuffering);

  // Safe max width for face cam overlay so it never obscures screen sharing
  const maxSafeCamWidth = Math.max(
    CAM_OVERLAY_MIN_WIDTH,
    Math.min(240, Math.floor(stageWidth * (isScreenActive ? 0.28 : 0.34)))
  );
  const effectiveCamWidth = Math.min(camOverlayWidth, maxSafeCamWidth);

  const getCamMinY = () => {
    if (isFullscreen) return 96;
    if (isScreenActive) return 52;
    return CAM_OVERLAY_EDGE_PAD;
  };

  const clampCamPos = (x: number, y: number) => {
    const stageEl = videoStageRef.current;
    const overlayEl = camOverlayRef.current;
    if (!stageEl || !overlayEl) return { x, y };
    const stageRect = stageEl.getBoundingClientRect();
    const overlayRect = overlayEl.getBoundingClientRect();
    const maxX = Math.max(CAM_OVERLAY_EDGE_PAD, stageRect.width - overlayRect.width - CAM_OVERLAY_EDGE_PAD);
    const minY = getCamMinY();
    const maxY = Math.max(minY, stageRect.height - overlayRect.height - CAM_OVERLAY_EDGE_PAD);
    return {
      x: Math.min(Math.max(CAM_OVERLAY_EDGE_PAD, x), maxX),
      y: Math.min(Math.max(minY, y), maxY),
    };
  };

  useEffect(() => {
    const stageEl = videoStageRef.current;
    if (!stageEl) return;
    const updateSize = () => {
      const rect = stageEl.getBoundingClientRect();
      if (rect.width > 0) setStageWidth(rect.width);
      setCamPos((prev) => {
        if (!prev) return null;
        const overlayEl = camOverlayRef.current;
        if (!overlayEl) return prev;
        const overlayRect = overlayEl.getBoundingClientRect();
        const maxX = Math.max(CAM_OVERLAY_EDGE_PAD, rect.width - overlayRect.width - CAM_OVERLAY_EDGE_PAD);
        const minY = isFullscreen ? 96 : isScreenActive ? 52 : CAM_OVERLAY_EDGE_PAD;
        const maxY = Math.max(minY, rect.height - overlayRect.height - CAM_OVERLAY_EDGE_PAD);
        return {
          x: Math.min(Math.max(CAM_OVERLAY_EDGE_PAD, prev.x), maxX),
          y: Math.min(Math.max(minY, prev.y), maxY),
        };
      });
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(stageEl);
    return () => observer.disconnect();
  }, [isFullscreen, isScreenActive]);

  const handleCamPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const stageEl = videoStageRef.current;
    const overlayEl = camOverlayRef.current;
    if (!stageEl || !overlayEl) return;
    const stageRect = stageEl.getBoundingClientRect();
    const overlayRect = overlayEl.getBoundingClientRect();
    camDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: camPos ? camPos.x : overlayRect.left - stageRect.left,
      origY: camPos ? camPos.y : overlayRect.top - stageRect.top,
      moved: false,
    };
    didDragCamRef.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCamPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = camDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      drag.moved = true;
      didDragCamRef.current = true;
    }
    if (!drag.moved) return;
    setCamPos(clampCamPos(drag.origX + dx, drag.origY + dy));
  };

  const handleCamPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = camDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    camDragRef.current = null;
  };

  const handleCamTileExpand = (id: string) => {
    if (didDragCamRef.current) {
      didDragCamRef.current = false;
      return;
    }
    setExpandedCamId(id);
  };

  // Bind incoming or local WebRTC screen share stream to the video element
  useEffect(() => {
    const videoEl = screenVideoRef.current;
    if (!videoEl) return;
    if (screenStream) {
      videoEl.srcObject = screenStream;
      void videoEl.play().catch(() => undefined);
    } else {
      videoEl.srcObject = null;
    }
  }, [screenStream]);

  // Independent viewer-side visual safety scanner for remote screen shares
  useEffect(() => {
    if (!contentSafetyEnabled || !screenStream || isSelfSharing) {
      viewerSafetyMonitorRef.current?.stop();
      viewerSafetyMonitorRef.current = null;
      return;
    }
    const videoEl = screenVideoRef.current;
    if (!videoEl) return;
    const monitor = new ScreenSafetyMonitor((alert) => {
      triggerContentSafetyAlert(alert, false);
    });
    viewerSafetyMonitorRef.current = monitor;
    monitor.start(videoEl);
    return () => {
      monitor.stop();
      if (viewerSafetyMonitorRef.current === monitor) {
        viewerSafetyMonitorRef.current = null;
      }
    };
  }, [contentSafetyEnabled, screenStream, isSelfSharing, triggerContentSafetyAlert]);

  // Guard against blocked media titles/URLs arriving from room state
  useEffect(() => {
    if (!media || !contentSafetyEnabled) return;
    const urlCandidate = media.adapter === "direct-url" ? media.mediaId : undefined;
    const alert = analyzeMediaSafety({ url: urlCandidate, title: media.title });
    if (alert) {
      adapterRef.current?.pause();
      adapterRef.current?.setMuted(true);
      triggerContentSafetyAlert(alert, false);
    }
  }, [media, contentSafetyEnabled, triggerContentSafetyAlert]);

  // Pause and mute any previously loaded video while screen share is active
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!adapter) return;
    if (isScreenActive) {
      adapter.pause();
      adapter.setMuted(true);
    } else {
      adapter.setMuted(isMuted);
    }
  }, [isScreenActive, isMuted]);

  // Sync user volume + Auto-Ducking to both media adapter and WebRTC screen video
  useEffect(() => {
    const duckFactor = inVoice && autoDucking && isAnyoneSpeaking ? 0.3 : 1.0;
    const blockedMute = Boolean(contentSafetyAlert);
    const effective =
      isMuted || blockedMute ? 0 : Math.max(0, Math.min(1, (volume / 100) * duckFactor));
    if (!isScreenActive) {
      adapterRef.current?.setMuted(isMuted || blockedMute || volume === 0);
      adapterRef.current?.setVolume(effective);
    }
    if (screenVideoRef.current && !isSelfSharing) {
      screenVideoRef.current.muted = isMuted || blockedMute || volume === 0;
      screenVideoRef.current.volume = effective;
    }
  }, [
    volume,
    isMuted,
    inVoice,
    autoDucking,
    isAnyoneSpeaking,
    isScreenActive,
    isSelfSharing,
    contentSafetyAlert,
  ]);

  // Close vertical volume popover when clicking outside
  useEffect(() => {
    if (!volumeOpen) return;
    const onOutside = (e: PointerEvent) => {
      const container = volumePopoverRef.current;
      if (container && e.target instanceof Node && !container.contains(e.target)) {
        setVolumeOpen(false);
      }
    };
    window.addEventListener("pointerdown", onOutside);
    return () => window.removeEventListener("pointerdown", onOutside);
  }, [volumeOpen]);

  // Check room metadata on mount
  useEffect(() => {
    let cancelled = false;
    setCheckingRoom(true);
    setGateError(null);

    fetchRoomInfoApi(roomId)
      .then((info) => {
        if (cancelled) return;
        setRoomExists(info.exists);
        setRoomHasPin(info.hasPin);
        setCheckingRoom(false);

        const hasHostToken = Boolean(loadHostToken(roomId));
        const usableName = (initialNickname || loadNickname()).trim();

        // Auto-connect if we came straight from create/join form OR host recovering session
        if (info.exists && usableName && (initialNickname || hasHostToken || !info.hasPin)) {
          if (initialNickname || hasHostToken) {
            setJoinedAttempted(true);
            connect({
              roomId,
              nickname: usableName,
              pin: initialPin || undefined,
            });
          }
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setCheckingRoom(false);
        setGateError(err instanceof Error ? err.message : "Gagal menghubungi server.");
      });

    return () => {
      cancelled = true;
    };
  }, [roomId, initialNickname, initialPin, connect]);

  // Cleanup WebSocket and player adapter on unmount
  useEffect(() => {
    return () => {
      adapterRef.current?.destroy();
      adapterRef.current = null;
      disconnect();
    };
  }, [disconnect]);

  // Track fullscreen changes and auto-restore orientation on exit
  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (!fs && !isLandscapeLocked) {
        void setAppOrientation("auto");
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, [isLandscapeLocked]);

  // Unlock orientation & disable auto-PiP when leaving the room
  useEffect(() => {
    return () => {
      void setAppOrientation("auto");
      void setNativePipEnabled(false);
    };
  }, []);

  // Automatically enable Android PiP and keep session persisted while connected in a room
  useEffect(() => {
    const active = status === "connected";
    void setNativePipEnabled(active);
    if (active) {
      const name = (joinName || initialNickname || loadNickname()).trim();
      if (name) {
        saveLastRoomSession({ roomId, nickname: name, pin: joinPin || initialPin || undefined });
      }
      // Keep Android Foreground Service + WakeLock running so screen-off doesn't pause playback
      const cap = (
        window as unknown as {
          Capacitor?: {
            isNativePlatform?: () => boolean;
            getPlatform?: () => string;
            Plugins?: {
              SyncRoomPlayer?: {
                startVoiceForegroundService?: (opts: { roomId: string }) => Promise<unknown>;
              };
            };
          };
        }
      ).Capacitor;
      if (cap?.isNativePlatform?.() && cap.getPlatform?.() === "android") {
        void cap.Plugins?.SyncRoomPlayer?.startVoiceForegroundService?.({ roomId }).catch(() => undefined);
      }
    } else if (status === "ended" || errorCode === "ROOM_NOT_FOUND") {
      clearLastRoomSession();
    }
  }, [status, errorCode, roomId, joinName, initialNickname, joinPin, initialPin]);

  // Listen for native Android PiP mode changes so the floating PiP box shows pure full-bleed video
  useEffect(() => {
    const onPipChange = (ev: Event) => {
      const detail = (ev as CustomEvent<{ inPip?: boolean }>).detail;
      setInPipMode(Boolean(detail?.inPip));
    };
    window.addEventListener("ldr-pip-change", onPipChange);
    return () => window.removeEventListener("ldr-pip-change", onPipChange);
  }, []);

  // Mount or switch MediaAdapter when room media changes
  useEffect(() => {
    const container = playerContainerRef.current;
    if (!container || !media) {
      if (adapterRef.current) {
        adapterRef.current.destroy();
        adapterRef.current = null;
      }
      setLocalTime(0);
      setLocalDuration(0);
      return;
    }

    // Reuse existing adapter if same media
    if (
      media.adapter === "youtube" &&
      adapterRef.current instanceof YouTubeAdapter &&
      adapterRef.current.getVideoId() === media.mediaId
    ) {
      return;
    }
    if (
      media.adapter === "vimeo" &&
      adapterRef.current instanceof VimeoAdapter &&
      adapterRef.current.getVideoId() === media.mediaId
    ) {
      return;
    }
    if (
      media.adapter === "direct-url" &&
      adapterRef.current instanceof DirectUrlAdapter &&
      adapterRef.current.getUrl() === media.mediaId
    ) {
      return;
    }
    if (media.adapter === "local-file" && adapterRef.current instanceof LocalFileAdapter) {
      return;
    }

    // Destroy previous adapter before mounting new one
    if (adapterRef.current) {
      adapterRef.current.destroy();
      adapterRef.current = null;
    }

    setMediaError(null);
    setLocalReady(false);
    setMismatchWarning(null);

    let newAdapter: MediaAdapter;
    if (media.adapter === "youtube") {
      newAdapter = new YouTubeAdapter(media.mediaId);
    } else if (media.adapter === "vimeo") {
      newAdapter = new VimeoAdapter(media.mediaId);
    } else if (media.adapter === "direct-url") {
      newAdapter = new DirectUrlAdapter(media.mediaId);
    } else {
      newAdapter = new LocalFileAdapter(localFileRef.current);
    }

    adapterRef.current = newAdapter;

    const unsubscribe = newAdapter.onStateChange((event) => {
      setLocalTime(event.currentTime);
      if (event.duration > 0) setLocalDuration(event.duration);

      if (event.type === "error" && event.errorMessage) {
        setMediaError(event.errorMessage);
        return;
      }

      if (event.type === "ended") {
        const state = useRoomStore.getState();
        if (state.isHost && state.playlist.length > 0) {
          state.playNextFromPlaylist();
        }
        return;
      }

      if (event.type === "buffering") {
        sendBuffering(true, event.currentTime);
      } else if (event.type === "playing") {
        sendBuffering(false, event.currentTime);
      }

      if (event.type === "ready" && media.adapter === "local-file") {
        const isMismatch = checkDurationMismatch(media.durationSec, event.duration);
        setLocalReady(true);
        setMismatchWarning(
          isMismatch
            ? `Durasi file lokal (${formatTimecode(event.duration)}) berbeda lebih dari 3 detik dari file host (${formatTimecode(media.durationSec)}). Pastikan kalian memutar versi video yang sama.`
            : null
        );
        sendLocalMediaStatus(true, isMismatch);
      }

      if (applyingRemoteRef.current) return;
      if (!useRoomStore.getState().isHost && useRoomStore.getState().settings.controlMode !== "democracy") {
        return;
      }

      if (event.type === "play") {
        lastPolledTimeRef.current = event.currentTime;
        lastPolledAtRef.current = Date.now();
        sendControlPlay(event.currentTime);
      } else if (event.type === "pause") {
        lastPolledTimeRef.current = event.currentTime;
        lastPolledAtRef.current = Date.now();
        sendControlPause(event.currentTime);
      } else if (event.type === "seeked") {
        lastPolledTimeRef.current = event.currentTime;
        lastPolledAtRef.current = Date.now();
        sendControlSeek(event.currentTime);
      }
    });

    newAdapter
      .mount(container)
      .then(() => {
        if (media.adapter !== "local-file") {
          setLocalReady(true);
          const currentSubtitle = useRoomStore.getState().subtitle;
          if (currentSubtitle) {
            newAdapter.setSubtitleTrack(currentSubtitle.vttContent, currentSubtitle.label);
          }
        }
      })
      .catch((err) => {
        setMediaError(err instanceof Error ? err.message : "Gagal memuat media.");
      });

    return () => {
      unsubscribe();
    };
  }, [media, sendBuffering, sendControlPause, sendControlPlay, sendControlSeek, sendLocalMediaStatus]);

  // Apply subtitle updates to active adapter
  useEffect(() => {
    adapterRef.current?.setSubtitleTrack(subtitle?.vttContent ?? null, subtitle?.label ?? "Subtitle");
  }, [subtitle]);

  // Apply remote playback state transitions
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!adapter || !media) return;

    applyingRemoteRef.current = true;
    const action = evaluateDrift(adapter.getCurrentTime(), adapter.getDuration());

    if (action.kind === "hard-seek") {
      void adapter.seek(action.targetTimeSec);
      lastPolledTimeRef.current = action.targetTimeSec;
      lastPolledAtRef.current = Date.now();
      adapter.setPlaybackRate(action.targetRate);
    } else if (action.kind === "soft-sync") {
      adapter.setPlaybackRate(action.targetRate);
    } else {
      adapter.setPlaybackRate(playback.playbackRate);
    }

    if (playback.isPlaying) {
      void adapter.play();
    } else {
      void adapter.pause();
    }

    const resetTimer = window.setTimeout(() => {
      applyingRemoteRef.current = false;
    }, 350);

    return () => window.clearTimeout(resetTimer);
  }, [playback, media, evaluateDrift]);

  // Fast local seek detector for YouTube/Vimeo iframes (which do not emit a native "seeked" event)
  useEffect(() => {
    if (status !== "connected" || !media || !canControl || isScreenActive) {
      lastPolledTimeRef.current = null;
      return;
    }

    const poll = window.setInterval(() => {
      const adapter = adapterRef.current;
      if (!adapter || applyingRemoteRef.current) return;
      const curTime = adapter.getCurrentTime();
      const dur = adapter.getDuration();
      const now = Date.now();
      setLocalTime(curTime);
      if (dur > 0) setLocalDuration(dur);

      const prevTime = lastPolledTimeRef.current;
      const elapsedSec = Math.max(0, (now - lastPolledAtRef.current) / 1000);
      lastPolledTimeRef.current = curTime;
      lastPolledAtRef.current = now;

      if (prevTime === null) return;
      const pb = useRoomStore.getState().playback;
      const expected = pb.isPlaying ? prevTime + elapsedSec * pb.playbackRate : prevTime;
      if (Math.abs(curTime - expected) > 1.8) {
        sendControlSeek(curTime, pb.isPlaying);
      }
    }, 500);

    return () => window.clearInterval(poll);
  }, [status, media, canControl, isScreenActive, sendControlSeek]);

  // Periodic 3-tier drift check every 2.5 seconds (ARCHITECTURE.md 3.3)
  useEffect(() => {
    if (status !== "connected" || !media) return;

    const interval = window.setInterval(() => {
      const adapter = adapterRef.current;
      if (!adapter || applyingRemoteRef.current) return;
      const curTime = adapter.getCurrentTime();
      const dur = adapter.getDuration();
      setLocalTime(curTime);
      if (dur > 0) setLocalDuration(dur);

      // Host / authorized controller owns manual seeking; never snap them back mid-scrub
      if (canControl) return;

      const action = evaluateDrift(curTime, dur);
      if (action.kind === "hard-seek") {
        applyingRemoteRef.current = true;
        void adapter.seek(action.targetTimeSec);
        lastPolledTimeRef.current = action.targetTimeSec;
        lastPolledAtRef.current = Date.now();
        adapter.setPlaybackRate(action.targetRate);
        window.setTimeout(() => {
          applyingRemoteRef.current = false;
        }, 300);
      } else if (action.kind === "soft-sync") {
        adapter.setPlaybackRate(action.targetRate);
      } else {
        adapter.setPlaybackRate(useRoomStore.getState().playback.playbackRate);
      }
    }, 2500);

    return () => window.clearInterval(interval);
  }, [status, media, canControl, evaluateDrift]);

  const handleGateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setGateError(null);
    clearError();

    const cleanName = joinName.trim();
    if (!cleanName) {
      setGateError("Masukkan nama panggilan terlebih dahulu.");
      return;
    }
    if (roomHasPin && !/^\d{4,6}$/.test(joinPin.trim())) {
      setGateError("Masukkan PIN ruang 4 sampai 6 angka.");
      return;
    }

    saveNickname(cleanName);
    setJoinedAttempted(true);
    connect({
      roomId,
      nickname: cleanName,
      pin: joinPin.trim() || undefined,
    });
  };

  const parseMediaFromUrl = (rawUrl: string) => {
    const ytId = extractYouTubeVideoId(rawUrl);
    if (ytId) {
      return {
        media: {
          adapter: "youtube" as const,
          mediaId: ytId,
          title: "Video YouTube",
          durationSec: 0,
        },
        label: "Video YouTube",
      };
    }

    const vimeoId = extractVimeoVideoId(rawUrl);
    if (vimeoId) {
      return {
        media: {
          adapter: "vimeo" as const,
          mediaId: vimeoId,
          title: "Video Vimeo",
          durationSec: 0,
        },
        label: "Video Vimeo",
      };
    }

    if (isDirectVideoUrl(rawUrl)) {
      const label = isHlsUrl(rawUrl) ? "Stream HLS" : "Video URL";
      const filePart = rawUrl.split("/").pop()?.split("?")[0] ?? label;
      return {
        media: {
          adapter: "direct-url" as const,
          mediaId: rawUrl,
          title: filePart.slice(0, 80) || label,
          durationSec: 0,
        },
        label,
      };
    }

    return null;
  };

  const resolveMediaWithTitle = async (rawUrl: string) => {
    const parsed = parseMediaFromUrl(rawUrl);
    if (!parsed) return null;
    if (parsed.media.adapter === "youtube" || parsed.media.adapter === "vimeo") {
      const realTitle = await fetchMediaTitleApi(parsed.media.adapter, parsed.media.mediaId);
      if (realTitle) {
        return {
          ...parsed,
          media: { ...parsed.media, title: realTitle },
        };
      }
    }
    return parsed;
  };

  const handleLoadYouTube = async (e: React.FormEvent) => {
    e.preventDefault();
    setMediaError(null);
    setMediaFeedback(null);

    const rawUrl = youtubeUrl.trim();
    if (contentSafetyEnabled) {
      const urlAlert = analyzeMediaSafety({ url: rawUrl });
      if (urlAlert) {
        triggerContentSafetyAlert(urlAlert, false);
        setMediaError(`${urlAlert.title} — ${urlAlert.reason}`);
        return;
      }
    }
    if (!parseMediaFromUrl(rawUrl)) {
      setMediaError(
        "Tautan belum dikenali. Gunakan tautan YouTube, Vimeo, atau stream langsung .mp4 / .webm / .m3u8 (HLS)."
      );
      return;
    }

    setResolvingMedia(true);
    try {
      const resolved = await resolveMediaWithTitle(rawUrl);
      if (!resolved) return;
      if (contentSafetyEnabled) {
        const titleAlert = analyzeMediaSafety({ url: rawUrl, title: resolved.media.title });
        if (titleAlert) {
          triggerContentSafetyAlert(titleAlert, false);
          setMediaError(`${titleAlert.title} — ${titleAlert.reason}`);
          return;
        }
      }
      sendMedia(resolved.media);
      setYoutubeUrl("");
      setMediaFeedback(`${resolved.media.title} dimuat untuk seluruh peserta.`);
    } finally {
      setResolvingMedia(false);
    }
  };

  const handleAddToPlaylist = async () => {
    setMediaError(null);
    setMediaFeedback(null);

    const rawUrl = youtubeUrl.trim();
    if (contentSafetyEnabled) {
      const urlAlert = analyzeMediaSafety({ url: rawUrl });
      if (urlAlert) {
        triggerContentSafetyAlert(urlAlert, false);
        setMediaError(`${urlAlert.title} — ${urlAlert.reason}`);
        return;
      }
    }
    const initial = parseMediaFromUrl(rawUrl);
    if (!initial) {
      setMediaError(
        "Tautan belum dikenali. Gunakan tautan YouTube, Vimeo, atau stream langsung .mp4 / .webm / .m3u8 (HLS)."
      );
      return;
    }

    const isDuplicate = playlist.some(
      (item) =>
        item.media.adapter === initial.media.adapter &&
        item.media.mediaId === initial.media.mediaId
    );
    if (isDuplicate) {
      setMediaError("Video tersebut sudah ada di dalam playlist.");
      return;
    }

    setResolvingMedia(true);
    try {
      const resolved = await resolveMediaWithTitle(rawUrl);
      if (!resolved) return;
      if (contentSafetyEnabled) {
        const titleAlert = analyzeMediaSafety({ url: rawUrl, title: resolved.media.title });
        if (titleAlert) {
          triggerContentSafetyAlert(titleAlert, false);
          setMediaError(`${titleAlert.title} — ${titleAlert.reason}`);
          return;
        }
      }
      addToPlaylist(resolved.media);
      setYoutubeUrl("");
      setMediaFeedback(`"${resolved.media.title}" ditambahkan ke playlist.`);
    } finally {
      setResolvingMedia(false);
    }
  };

  const handleSelectLocalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setMediaError(null);
    setMediaFeedback(null);
    if (contentSafetyEnabled) {
      const fileAlert = analyzeMediaSafety({ filename: file.name });
      if (fileAlert) {
        triggerContentSafetyAlert(fileAlert, false);
        setMediaError(`${fileAlert.title} — ${fileAlert.reason}`);
        e.target.value = "";
        return;
      }
    }
    setCodecWarning(detectCodecWarning(file.name));
    localFileRef.current = file;

    // Read duration locally without uploading file
    const tempUrl = URL.createObjectURL(file);
    const probeVideo = document.createElement("video");
    probeVideo.preload = "metadata";
    probeVideo.src = tempUrl;

    const probedDuration = await new Promise<number>((resolve) => {
      const timeout = window.setTimeout(() => resolve(0), 4000);
      probeVideo.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        resolve(Number.isFinite(probeVideo.duration) ? probeVideo.duration : 0);
      };
      probeVideo.onerror = () => {
        window.clearTimeout(timeout);
        resolve(0);
      };
    });
    URL.revokeObjectURL(tempUrl);

    const fp = await computeLocalFileFingerprint(file, probedDuration);
    if (fp.codecWarning) {
      setCodecWarning(fp.codecWarning);
    }

    // If a local file is already active in the room and user is a guest matching it
    if (media?.adapter === "local-file" && !canControl) {
      if (adapterRef.current instanceof LocalFileAdapter) {
        adapterRef.current.setFile(file);
      }
      const isMismatch = checkDurationMismatch(media.durationSec, probedDuration);
      setLocalReady(true);
      setMismatchWarning(
        isMismatch
          ? `Durasi file lokal (${formatTimecode(probedDuration)}) berbeda lebih dari 3 detik dari file host (${formatTimecode(media.durationSec)}).`
          : null
      );
      sendLocalMediaStatus(true, isMismatch);
      setMediaFeedback(`File lokal dipilih: ${file.name}`);
      return;
    }

    // Host (or democracy participant) sets the room's local file descriptor
    if (adapterRef.current instanceof LocalFileAdapter) {
      adapterRef.current.setFile(file);
    }
    sendMedia({
      adapter: "local-file",
      mediaId: fp.fingerprint,
      title: file.name,
      durationSec: probedDuration,
      fingerprint: fp.fingerprint,
      fileSizeBytes: fp.fileSizeBytes,
    });
    setLocalReady(true);
    setMediaFeedback(`File lokal siap diputar (tidak diunggah ke server): ${file.name}`);
  };

  const handleSelectSubtitle = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMediaError(null);
    setMediaFeedback(null);

    if (!isSupportedSubtitleFileName(file.name)) {
      setMediaError("Format subtitle harus .srt atau .vtt.");
      return;
    }

    const raw = await file.text();
    const vtt = convertSrtToVtt(raw);
    if (!isSubtitleWithinLimit(vtt)) {
      setMediaError("Ukuran file subtitle melebihi batas maksimal 512 KB.");
      return;
    }

    sendSubtitle(file.name, vtt);
    setMediaFeedback(`Subtitle dibagikan ke ruang: ${file.name}`);
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    typingActiveRef.current = false;
    sendChat(text);
    setChatInput("");
    setEmojiPickerOpen(false);
  };

  const handleInsertEmoji = (emoji: string) => {
    handleChatInputChange(`${chatInput}${emoji}`);
  };

  const typingStopTimerRef = useRef<number | null>(null);
  const typingActiveRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const handleChatInputChange = (val: string) => {
    setChatInput(val);
    const hasText = val.trim().length > 0;
    if (hasText && !typingActiveRef.current) {
      typingActiveRef.current = true;
      sendTyping(true);
    }
    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
    }
    if (!hasText) {
      if (typingActiveRef.current) {
        typingActiveRef.current = false;
        sendTyping(false);
      }
      return;
    }
    typingStopTimerRef.current = window.setTimeout(() => {
      typingActiveRef.current = false;
      sendTyping(false);
    }, 2000);
  };

  useEffect(() => {
    setChatTabOpen((activeTab === "chat" && !theaterMode) || (isFullscreen && fullscreenChatOpen));
  }, [activeTab, theaterMode, isFullscreen, fullscreenChatOpen, setChatTabOpen]);

  useEffect(() => {
    if (!isFullscreen) {
      if (fullscreenChatOpen) setFullscreenChatOpen(false);
      if (fullscreenPlaylistOpen) setFullscreenPlaylistOpen(false);
    }
  }, [isFullscreen, fullscreenChatOpen, fullscreenPlaylistOpen]);

  useEffect(() => {
    return () => {
      if (typingStopTimerRef.current !== null) {
        window.clearTimeout(typingStopTimerRef.current);
      }
    };
  }, []);

  const typingNames = Object.values(typingUsers);

  useEffect(() => {
    if (activeTab !== "chat" || theaterMode) return;
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, activeTab, theaterMode, typingNames.length]);

  useEffect(() => {
    if (!isFullscreen || !fullscreenChatOpen) return;
    fullscreenChatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, isFullscreen, fullscreenChatOpen, typingNames.length]);

  const handleCopyLink = async () => {
    const url = `${getShareBaseUrl()}/room/${roomId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setShareOpen(true);
    }
  };

  const handleTogglePlay = () => {
    if (!canControl || !media) return;
    const t = adapterRef.current?.getCurrentTime() ?? localTime;
    if (playback.isPlaying) {
      sendControlPause(t);
    } else {
      sendControlPlay(t);
    }
  };

  const handleSeekRelative = (deltaSec: number) => {
    if (!canControl || !media) return;
    const cur = adapterRef.current?.getCurrentTime() ?? localTime;
    const target = Math.max(0, cur + deltaSec);
    sendControlSeek(target);
  };

  const applyVolumePercent = (nextPct: number) => {
    const clamped = Math.round(Math.max(0, Math.min(100, nextPct)));
    setVolume(clamped);
    if (clamped === 0) {
      setIsMuted(true);
    } else {
      prevVolumeRef.current = clamped;
      setIsMuted(false);
    }
  };

  const updateVolumeFromClientY = (clientY: number) => {
    const track = volumeTrackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = 1 - (clientY - rect.top) / rect.height;
    applyVolumePercent(ratio * 100);
  };

  const handleToggleMute = () => {
    if (isMuted || volume === 0) {
      const restored = prevVolumeRef.current > 0 ? prevVolumeRef.current : 100;
      setVolume(restored);
      setIsMuted(false);
    } else {
      prevVolumeRef.current = volume;
      setVolume(0);
      setIsMuted(true);
    }
  };

  const handleToggleFullscreen = async () => {
    const el = videoStageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        if (!isLandscapeLocked) {
          void setAppOrientation("auto");
        }
      } else {
        await el.requestFullscreen();
        void setAppOrientation("landscape");
      }
    } catch {
      // Ignore fullscreen API restriction
    }
  };

  const handleToggleLandscape = () => {
    const next = !isLandscapeLocked;
    setIsLandscapeLocked(next);
    void setAppOrientation(next ? "landscape" : "auto");
  };

  // Player keyboard shortcuts disabled while typing inside form fields
  useEffect(() => {
    if (status !== "connected") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        if (canControl && media) {
          const t = adapterRef.current?.getCurrentTime() ?? localTime;
          if (playback.isPlaying) sendControlPause(t);
          else sendControlPlay(t);
        }
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        void handleToggleFullscreen();
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setIsMuted((prev) => {
          const next = !prev;
          adapterRef.current?.setMuted(next);
          return next;
        });
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        setTheaterMode((prev) => !prev);
      } else if (e.key === "ArrowLeft" && canControl && media) {
        e.preventDefault();
        const cur = adapterRef.current?.getCurrentTime() ?? localTime;
        sendControlSeek(Math.max(0, cur - 5));
      } else if (e.key === "ArrowRight" && canControl && media) {
        e.preventDefault();
        const cur = adapterRef.current?.getCurrentTime() ?? localTime;
        sendControlSeek(Math.max(0, cur + 5));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [status, canControl, media, localTime, playback.isPlaying, sendControlPause, sendControlPlay, sendControlSeek]);

  const handleToggleCam = async () => {
    setVoiceFeedback(null);
    if (inCam) {
      stopCam();
      return;
    }
    try {
      await startCam();
    } catch (err) {
      setVoiceFeedback(
        err instanceof Error
          ? err.message
          : "Izin kamera ditolak. Aktifkan izin kamera lalu coba lagi."
      );
    }
  };

  const handleToggleVoice = async () => {
    setVoiceFeedback(null);
    if (inVoice) {
      leaveVoice();
      return;
    }
    try {
      await joinVoice();
    } catch (err) {
      setVoiceFeedback(
        err instanceof Error
          ? err.message
          : "Izin mikrofon ditolak. Aktifkan izin mikrofon lalu coba lagi."
      );
    }
  };

  const handleToggleScreenShare = async () => {
    setMediaError(null);
    setMediaFeedback(null);
    if (isSelfSharing) {
      stopScreenShare();
      setMediaFeedback("Berbagi layar dihentikan.");
      return;
    }
    try {
      await startScreenShare();
      setMediaFeedback("Layar Anda sedang dibagikan ke peserta ruang.");
    } catch (err) {
      setMediaError(
        err instanceof Error
          ? err.message
          : "Gagal membagikan layar. Pastikan izin berbagi tab atau layar diizinkan."
      );
    }
  };

  const handleReactionClick = (emoji: ReactionEmoji) => {
    sendReaction(emoji);
  };

  // =========================================================================
  // Loading / Not Found / Pre-Join PIN Gate States (R-27)
  // =========================================================================
  if (checkingRoom) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center p-6 bg-[var(--canvas)] text-[var(--text-primary)]">
        <p className="text-sm text-[var(--text-secondary)]">Memeriksa ruang {roomId}...</p>
      </div>
    );
  }

  if (status === "ended") {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center p-6 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <div className="w-full max-w-md rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center space-y-4">
          <h1 className="text-xl font-semibold">Siaran telah diakhiri</h1>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
            {roomEndedReason ??
              "Host telah mematikan siaran dan menutup ruang ini. Seluruh data ruang sementara sudah dihapus dari server."}
          </p>
          <Button variant="primary" onClick={onLeave} className="w-full">
            Kembali ke Beranda
          </Button>
        </div>
      </div>
    );
  }

  if (roomExists === false || errorCode === "ROOM_NOT_FOUND") {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center p-6 bg-[var(--canvas)] text-[var(--text-primary)]">
        <div className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface-card)] p-6 text-center space-y-4">
          <h1 className="text-xl font-semibold">Ruang tidak ditemukan</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Ruang <span className="font-mono-time">{roomId}</span> mungkin sudah berakhir atau kode
            tautan tidak sesuai.
          </p>
          <Button variant="primary" onClick={onLeave} className="w-full">
            Kembali ke Beranda
          </Button>
        </div>
      </div>
    );
  }

  if (
    status !== "connected" &&
    (!joinedAttempted || errorCode === "PIN_REQUIRED" || errorCode === "INVALID_PIN" || status === "error")
  ) {
    return (
      <div className="min-h-dvh flex flex-col bg-[var(--canvas)] text-[var(--text-primary)]">
        <header className="sr-safe-top w-full border-b border-[var(--border)] bg-[var(--surface-panel)]">
          <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onLeave();
              }}
              className="sr-focus flex items-center gap-2 rounded-lg py-1 font-semibold"
            >
              <BrandLogo size={28} />
              LDR Room
            </a>
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <form
            onSubmit={handleGateSubmit}
            className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface-card)] p-6 space-y-4"
          >
            <div>
              <h1 className="text-xl font-semibold">Masuk ke Ruang Nonton</h1>
              <p className="text-sm text-[var(--text-secondary)] mt-1">
                Kode ruang: <span className="font-mono-time text-[var(--text-primary)]">{roomId}</span>
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="gate-nickname" className="block text-sm font-medium">
                Nama panggilan
              </label>
              <input
                id="gate-nickname"
                type="text"
                maxLength={32}
                value={joinName}
                onChange={(e) => setJoinName(e.target.value)}
                placeholder="Contoh: Dita"
                className="sr-input w-full px-3.5 text-sm"
                autoFocus
              />
            </div>

            {(roomHasPin || errorCode === "PIN_REQUIRED" || errorCode === "INVALID_PIN") && (
              <div className="space-y-1.5">
                <label htmlFor="gate-pin" className="block text-sm font-medium">
                  PIN ruang
                </label>
                <input
                  id="gate-pin"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={joinPin}
                  onChange={(e) => setJoinPin(e.target.value.replace(/\D/g, ""))}
                  placeholder="4 sampai 6 angka"
                  className="sr-input w-full px-3.5 text-sm font-mono-time tracking-widest"
                />
              </div>
            )}

            {(gateError || errorMessage) && (
              <div
                role="alert"
                className="rounded-lg border border-[var(--status-error-border)] bg-[var(--status-error-bg)] px-3.5 py-2.5 text-sm text-[var(--status-error)]"
              >
                {gateError || errorMessage}
              </div>
            )}

            <Button type="submit" variant="primary" className="w-full" disabled={status === "connecting"}>
              {status === "connecting" ? "Menghubungkan..." : "Gabung Ruang"}
            </Button>
          </form>
        </main>
      </div>
    );
  }

  const syncLabel =
    status !== "connected"
      ? "Menghubungkan"
      : syncHealth === "soft-sync"
        ? `Koreksi · ${lastDriftMs}ms`
        : syncHealth === "hard-seek"
          ? "Menyelaraskan"
          : `Tersinkron · ${rttMs}ms`;

  const syncDotClass =
    status !== "connected"
      ? "bg-[var(--status-buffering)]"
      : syncHealth === "synced"
        ? "bg-[var(--status-synced)]"
        : "bg-[var(--status-buffering)]";

  const recentOverlayMessages = messages
    .filter((m) => !m.isSystem && overlayNow - m.timestamp < OVERLAY_MSG_TOTAL_MS)
    .slice(-5);

  return (
    <div className="fixed inset-0 h-dvh w-full overflow-hidden flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {!inPipMode && (
      <header className="sr-safe-top w-full border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
        <div className="w-full px-3 sm:px-5 min-h-16 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={onLeave}
              aria-label="Kembali ke beranda"
              className="sr-focus min-h-11 px-2.5 rounded-lg flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
            >
              <BrandLogo size={28} />
              <span className="font-semibold hidden sm:inline">LDR Room</span>
            </button>

            <div className="hidden md:flex items-center gap-2 px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--surface-card)] text-xs">
              <span className={`h-2 w-2 rounded-full ${syncDotClass}`} aria-hidden="true" />
              <span className="text-[var(--text-secondary)]">{syncLabel}</span>
            </div>

            <span className="font-mono-time text-xs text-[var(--text-secondary)] truncate hidden lg:inline">
              {roomId}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Button variant="secondary" size="sm" onClick={handleCopyLink} aria-label="Salin tautan ruang">
              <span className="sm:hidden">{copiedLink ? "OK" : "Salin"}</span>
              <span className="hidden sm:inline">{copiedLink ? "Disalin" : "Salin Tautan"}</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setShareOpen(true)} aria-label="Tampilkan QR Code">
              <span className="sm:hidden">QR</span>
              <span className="hidden sm:inline">QR Code</span>
            </Button>
            {isHost ? (
              <Button variant="danger" size="sm" onClick={() => setEndConfirmOpen(true)}>
                Akhiri
              </Button>
            ) : (
              <Button variant="danger" size="sm" onClick={onLeave} aria-label="Keluar dari ruang">
                Keluar
              </Button>
            )}
            <button
              type="button"
              onClick={() => setTheaterMode((v) => !v)}
              aria-label={theaterMode ? "Tampilkan menu & obrolan" : "Sembunyikan menu & obrolan"}
              title={theaterMode ? "Tampilkan menu & obrolan" : "Sembunyikan menu & obrolan"}
              aria-pressed={theaterMode}
              className="sr-focus inline-flex min-h-11 min-w-11 rounded-[6px] border border-[var(--border)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)] items-center justify-center cursor-pointer"
            >
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <rect x="3" y="4" width="18" height="16" rx="2" />
                {!theaterMode && <path d="M15 4v16" />}
              </svg>
            </button>
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          </div>
        </div>
      </header>
      )}

      <main
        className={`flex-1 w-full grid grid-cols-1 ${
          theaterMode || inPipMode
            ? "grid-rows-1"
            : "grid-rows-[auto_1fr] md:grid-rows-1 md:grid-cols-[1fr_300px] lg:grid-cols-[1fr_340px]"
        } min-h-0 overflow-hidden`}
      >
        {/* Left: Video Stage & Transport Controls */}
        <section className="flex flex-col min-w-0 min-h-0 h-full overflow-hidden bg-[var(--canvas)]">
          {/* Notification banners for real states */}
          {errorMessage && (
            <div
              role="alert"
              className="px-4 py-2.5 bg-[var(--status-error-bg)] border-b border-[var(--status-error-border)] text-sm text-[var(--status-error)] flex items-center justify-between gap-3"
            >
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={clearError}
                className="sr-focus min-h-8 px-2 text-xs underline cursor-pointer shrink-0"
              >
                Tutup
              </button>
            </div>
          )}

          {bufferingUsers.length > 0 && (
            <div className="px-4 py-2 bg-[var(--status-warn-bg)] border-b border-[var(--border)] text-xs text-[var(--text-primary)]">
              Sedang buffering: {bufferingUsers.map((u) => u.nickname).join(", ")}
            </div>
          )}

          {mismatchWarning && (
            <div
              role="alert"
              className="px-4 py-2.5 bg-[var(--status-error-bg)] border-b border-[var(--status-error-border)] text-xs text-[var(--status-error)]"
            >
              {mismatchWarning}
            </div>
          )}

          {codecWarning && (
            <div className="px-4 py-2 bg-[var(--status-warn-bg)] border-b border-[var(--border)] text-xs text-[var(--text-primary)] flex items-center justify-between gap-2">
              <span>{codecWarning}</span>
              <button
                type="button"
                onClick={() => setCodecWarning(null)}
                className="sr-focus text-xs underline cursor-pointer shrink-0"
              >
                Tutup
              </button>
            </div>
          )}

          {/* Compact media status bar above video so bottom control bar stays flush with chat input */}
          {!inPipMode && (media || isScreenActive) && (
            <div className="px-3 sm:px-4 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] text-xs text-[var(--text-secondary)] flex items-center justify-between gap-2 shrink-0">
              <div className="truncate">
                {isScreenActive ? (
                  <>
                    Menampilkan:{" "}
                    <span className="text-[var(--text-primary)] font-medium">
                      Layar bersama {screenSharerName ?? "Host"}
                      {isSelfSharing ? " (Anda)" : ""}
                    </span>
                  </>
                ) : (
                  <>
                    Diputar:{" "}
                    <span className="text-[var(--text-primary)] font-medium">
                      {media?.title ?? "Video"}
                    </span>
                    {subtitle && (
                      <span className="ml-2 text-[var(--accent)]">
                        Subtitle: {subtitle.label}
                      </span>
                    )}
                  </>
                )}
              </div>
              <span className="shrink-0">
                Mode: {settings.controlMode === "democracy" ? "Demokrasi" : "Host saja"}
              </span>
            </div>
          )}

          <div
            ref={videoStageRef}
            onPointerMove={isFullscreen ? revealHud : undefined}
            onPointerDown={isFullscreen ? revealHud : undefined}
            className={`${
              theaterMode || inPipMode
                ? "relative flex-1 min-h-0"
                : "sticky top-0 md:relative aspect-video md:aspect-auto md:flex-1 md:min-h-0"
            } z-20 w-full bg-black overflow-hidden border-b border-[var(--border-subtle)] md:border-b-0`}
          >
            <div
              ref={playerContainerRef}
              className={`w-full h-full ${isScreenActive ? "hidden" : ""} ${
                !canControl ? "pointer-events-none" : ""
              }`}
            />

            {/* Host-only shield: prevents participants from clicking YouTube/video controls directly */}
            {!canControl && !isScreenActive && media && (
              <div
                className="absolute inset-0 z-10 cursor-default"
                title="Kontrol pemutaran dikelola oleh host"
                aria-hidden="true"
              />
            )}

            {/* Live P2P WebRTC Screen Share Layer */}
            {isScreenActive && (
              <div className="absolute inset-0 bg-black z-10 flex items-center justify-center">
                {screenStream ? (
                  <video
                    ref={screenVideoRef}
                    autoPlay
                    playsInline
                    muted={isSelfSharing || isMuted || Boolean(contentSafetyAlert)}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <p className="text-sm text-[#A1A1AA] px-6 text-center">
                    Menghubungkan ke layar bersama {screenSharerName ?? "host"}...
                  </p>
                )}
              </div>
            )}

            {/* Illegal / NSFW Content Safety Block Overlay */}
            {contentSafetyAlert && (
              <ContentSafetyOverlay
                alert={contentSafetyAlert}
                isSelfSharing={isSelfSharing}
                isHost={isHost}
                isScreenActive={isScreenActive}
                onStopScreenShare={() => {
                  stopScreenShare();
                  setMediaFeedback("Berbagi layar dihentikan oleh Pelindung Konten.");
                }}
                onCloseMediaWarning={() => dismissContentSafetyAlert(0)}
                onRescan={() => {
                  viewerSafetyMonitorRef.current?.reset(0);
                  dismissContentSafetyAlert(0);
                }}
                onOverride={
                  contentSafetyAlert.allowOverride
                    ? () => {
                        viewerSafetyMonitorRef.current?.reset(30_000);
                        dismissContentSafetyAlert(30_000);
                      }
                    : undefined
                }
              />
            )}

            {/* Unified Top Stage HUD (auto-fades in fullscreen; tap/hover reveals smoothly) */}
            {(isScreenActive || isFullscreen) && (
              <div
                onMouseEnter={() => {
                  if (!isFullscreen) return;
                  hudHoveredRef.current = true;
                  clearHudHideTimer();
                  setHudVisible(true);
                }}
                onMouseLeave={() => {
                  if (!isFullscreen) return;
                  hudHoveredRef.current = false;
                  if (!fullscreenChatOpen && !fullscreenPlaylistOpen) scheduleHudHide();
                }}
                onPointerDown={() => {
                  if (isFullscreen) revealHud();
                }}
                style={
                  isFullscreen
                    ? { paddingTop: "calc(max(env(safe-area-inset-top, 0px), 28px) + 12px)" }
                    : { paddingTop: "12px" }
                }
                className={`absolute inset-x-0 top-0 z-30 px-3 pb-2 flex items-center justify-between gap-2 transition-opacity duration-500 ease-out ${
                  isFullscreen
                    ? hudVisible || fullscreenChatOpen || fullscreenPlaylistOpen
                      ? "opacity-100 pointer-events-auto"
                      : "opacity-0 pointer-events-auto"
                    : "opacity-100 pointer-events-none"
                }`}
              >
                {isScreenActive ? (
                  <div className="pointer-events-auto max-w-[65%] truncate px-3 py-1.5 rounded-[8px] bg-[var(--overlay-bg)] text-xs font-medium text-[#F3F4F6] border border-[var(--border-subtle)] shadow-sm">
                    Layar bersama: {screenSharerName ?? "Host"}
                    {isSelfSharing ? " (Anda)" : ""}
                  </div>
                ) : (
                  <span />
                )}

                {isFullscreen && (
                  <div className="pointer-events-auto flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setFullscreenPlaylistOpen((v) => !v);
                        setFullscreenChatOpen(false);
                      }}
                      aria-label={fullscreenPlaylistOpen ? "Tutup playlist" : "Buka playlist"}
                      aria-pressed={fullscreenPlaylistOpen}
                      className={`sr-focus min-h-11 px-3 rounded-[8px] border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer shadow-sm ${
                        fullscreenPlaylistOpen
                          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                          : "border-[var(--border-strong)] bg-[var(--overlay-bg)] text-[#F3F4F6]"
                      }`}
                    >
                      <span>Playlist</span>
                      {playlist.length > 0 && (
                        <span className="min-w-5 h-5 px-1 rounded-full bg-white/15 text-[11px] font-semibold inline-flex items-center justify-center">
                          {playlist.length}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setFullscreenChatOpen((v) => !v);
                        setFullscreenPlaylistOpen(false);
                      }}
                      aria-label={fullscreenChatOpen ? "Tutup obrolan" : "Buka obrolan"}
                      aria-pressed={fullscreenChatOpen}
                      className={`sr-focus min-h-11 px-3 rounded-[8px] border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer shadow-sm ${
                        fullscreenChatOpen
                          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                          : "border-[var(--border-strong)] bg-[var(--overlay-bg)] text-[#F3F4F6]"
                      }`}
                    >
                      <span>Chat</span>
                      {!fullscreenChatOpen && unreadChatCount > 0 && (
                        <span className="min-w-5 h-5 px-1 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] text-[11px] font-semibold inline-flex items-center justify-center">
                          {unreadChatCount}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleFullscreen()}
                      aria-label="Keluar layar penuh"
                      className="sr-focus min-h-11 px-3.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--overlay-bg)] text-[#F3F4F6] text-xs sm:text-sm font-medium inline-flex items-center gap-2 cursor-pointer shadow-sm"
                    >
                      <svg
                        aria-hidden="true"
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
                      </svg>
                      <span>Keluar</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Fullscreen / Landscape Overlay Playlist Drawer */}
            {isFullscreen && fullscreenPlaylistOpen && (
              <div
                role="dialog"
                aria-label="Playlist layar penuh"
                style={{
                  paddingTop: "calc(max(env(safe-area-inset-top, 0px), 28px) + 8px)",
                }}
                className="absolute top-0 right-0 bottom-0 z-40 w-[min(320px,82vw)] flex flex-col bg-[#0F1115]/90 backdrop-blur-md border-l border-[var(--border-strong)] text-[#F3F4F6]"
              >
                <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-sm font-semibold">Playlist ({playlist.length})</span>
                  <div className="flex items-center gap-1.5">
                    {canControl && playlist.length > 0 && (
                      <button
                        type="button"
                        onClick={playNextFromPlaylist}
                        className="sr-focus min-h-9 px-2.5 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)]/20 text-[11px] font-medium text-[#F6D58E] hover:bg-[var(--accent)]/30 cursor-pointer"
                      >
                        Berikutnya
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFullscreenPlaylistOpen(false)}
                      aria-label="Tutup panel playlist"
                      className="sr-focus min-h-9 px-2.5 rounded-[6px] border border-white/15 bg-white/5 text-xs text-[#F3F4F6] hover:bg-white/10 cursor-pointer"
                    >
                      Tutup
                    </button>
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2 sr-safe-bottom">
                  {playlist.length === 0 ? (
                    <p className="text-xs text-[#A1A1AA] text-center py-6">
                      Playlist kosong. Tambahkan video lewat tab Media.
                    </p>
                  ) : (
                    playlist.map((item, idx) => {
                      const isCurrent =
                        media?.adapter === item.media.adapter &&
                        media?.mediaId === item.media.mediaId;
                      return (
                        <div
                          key={item.id}
                          className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 ${
                            isCurrent
                              ? "border-[#E5A93B] bg-[#E5A93B]/15"
                              : "border-white/10 bg-white/5"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium truncate text-[#F3F4F6]">
                              {idx + 1}. {item.media.title ?? "Video"}
                            </p>
                            <p className="text-[11px] text-[#9CA3AF] truncate">
                              {isCurrent ? "Sedang diputar · " : ""}
                              {item.media.adapter} · {item.addedBy}
                            </p>
                          </div>
                          {canControl && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => playPlaylistItem(item.id)}
                                className="sr-focus min-h-8 px-2 rounded border border-white/20 bg-white/10 hover:bg-white/20 text-[11px] font-medium text-[#F3F4F6] cursor-pointer"
                              >
                                {isCurrent ? "Ulang" : "Putar"}
                              </button>
                              <button
                                type="button"
                                onClick={() => removeFromPlaylist(item.id)}
                                aria-label={`Hapus ${item.media.title ?? "video"}`}
                                className="sr-focus min-h-8 min-w-8 rounded border border-red-500/40 bg-red-500/15 text-red-300 text-xs font-semibold cursor-pointer"
                              >
                                ×
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Fullscreen / Landscape Overlay Chat Drawer */}
            {isFullscreen && fullscreenChatOpen && (
              <div
                role="dialog"
                aria-label="Obrolan layar penuh"
                style={{
                  paddingTop: "calc(max(env(safe-area-inset-top, 0px), 28px) + 8px)",
                }}
                className="absolute top-0 right-0 bottom-0 z-40 w-[min(320px,82vw)] flex flex-col bg-[#0F1115]/90 backdrop-blur-md border-l border-[var(--border-strong)] text-[#F3F4F6]"
              >
                <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-sm font-semibold">Obrolan</span>
                  <button
                    type="button"
                    onClick={() => setFullscreenChatOpen(false)}
                    aria-label="Tutup panel obrolan"
                    className="sr-focus min-h-9 px-2.5 rounded-[6px] border border-white/15 bg-white/5 text-xs text-[#F3F4F6] hover:bg-white/10 cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-2.5 flex flex-col gap-1.5">
                  {messages.length === 0 ? (
                    <p className="text-xs text-[#A1A1AA] text-center py-6">
                      Belum ada pesan.
                    </p>
                  ) : (
                    messages.map((msg) => {
                      if (msg.isSystem) {
                        return (
                          <div key={msg.id} className="text-[11px] text-[#A1A1AA] text-center py-0.5">
                            {msg.text}
                          </div>
                        );
                      }
                      const isSelf = msg.senderId === selfId;
                      return (
                        <div
                          key={msg.id}
                          className={`max-w-[88%] w-fit rounded-lg border px-2.5 py-1.5 text-xs ${
                            isSelf
                              ? "ml-auto bg-[#E5A93B]/20 border-[#E5A93B]/40"
                              : "mr-auto bg-white/10 border-white/10"
                          }`}
                        >
                          <div className="font-semibold text-[11px] text-[#E5A93B]">
                            {msg.senderName}
                            {isSelf ? " (Anda)" : ""}
                          </div>
                          <p className="mt-0.5 text-[#F3F4F6] break-words [overflow-wrap:anywhere] leading-snug">
                            {msg.text}
                          </p>
                        </div>
                      );
                    })
                  )}
                  <div ref={fullscreenChatEndRef} aria-hidden="true" />
                </div>

                {typingNames.length > 0 && (
                  <div className="px-3 py-1 flex items-center gap-1.5 text-[11px] text-[#D1D5DB] border-t border-white/10 shrink-0">
                    <span className="inline-flex items-center gap-1" aria-hidden="true">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#E5A93B] animate-bounce [animation-delay:-0.3s]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[#E5A93B] animate-bounce [animation-delay:-0.15s]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[#E5A93B] animate-bounce" />
                    </span>
                    <span className="truncate">
                      {typingNames.length === 1
                        ? `${typingNames[0]} sedang mengetik...`
                        : `${typingNames.slice(0, 2).join(", ")} sedang mengetik...`}
                    </span>
                  </div>
                )}

                {emojiPickerOpen && (
                  <div
                    role="group"
                    aria-label="Pilih emoji"
                    className="px-2.5 py-2 border-t border-white/10 bg-[#0F1115]/95 grid grid-cols-8 gap-1 shrink-0"
                  >
                    {CHAT_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => handleInsertEmoji(emoji)}
                        aria-label={`Sisipkan emoji ${emoji}`}
                        className="sr-focus min-h-8 rounded hover:bg-white/10 text-base cursor-pointer flex items-center justify-center"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={handleChatSubmit}
                  className="sr-safe-bottom px-2.5 py-2 border-t border-white/10 flex items-center gap-1.5 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => setEmojiPickerOpen((v) => !v)}
                    aria-label="Pilih emoji"
                    aria-expanded={emojiPickerOpen}
                    className="sr-focus min-h-10 min-w-10 rounded-[6px] border border-white/15 bg-black/40 text-base hover:bg-white/10 cursor-pointer shrink-0 flex items-center justify-center"
                  >
                    😊
                  </button>
                  <label htmlFor="fullscreen-chat-input" className="sr-only">
                    Tulis pesan obrolan layar penuh
                  </label>
                  <input
                    id="fullscreen-chat-input"
                    type="text"
                    maxLength={500}
                    value={chatInput}
                    onChange={(e) => handleChatInputChange(e.target.value)}
                    placeholder="Tulis pesan..."
                    className="sr-focus flex-1 min-w-0 min-h-10 rounded-[6px] border border-white/15 bg-black/40 px-2.5 text-xs text-[#F3F4F6] placeholder:text-[#9CA3AF]"
                  />
                  <Button type="submit" variant="primary" size="sm" disabled={!chatInput.trim()}>
                    Kirim
                  </Button>
                </form>
              </div>
            )}

            {/* Honest Empty State when no media is loaded yet */}
            {!media && !isScreenActive && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#0B0C0F] text-[#F4F4F5]">
                <h1 className="text-lg sm:text-xl font-semibold">Belum ada video dipilih</h1>
                <p className="text-sm text-[#A1A1AA] mt-2 max-w-md">
                  {canControl
                    ? "Buka tab Media untuk menempel tautan YouTube, Vimeo, stream langsung, atau memilih file film lokal."
                    : "Menunggu host memilih video YouTube atau file lokal untuk mulai menonton."}
                </p>
                {canControl && (
                  <Button
                    variant="primary"
                    size="sm"
                    className="mt-5"
                    onClick={() => {
                      if (document.fullscreenElement) {
                        void document.exitFullscreen().catch(() => undefined);
                      }
                      setActiveTab("media");
                    }}
                  >
                    Pilih Video
                  </Button>
                )}
              </div>
            )}

            {/* Local file prompt when guest hasn't selected their copy yet */}
            {media?.adapter === "local-file" && !localReady && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#0B0C0F]/95 text-[#F4F4F5] z-10">
                <h2 className="text-lg font-semibold">Pilih file lokal di perangkat Anda</h2>
                <p className="text-sm text-[#A1A1AA] mt-2 max-w-md">
                  Host sedang memutar <span className="text-white">{media.title ?? "file lokal"}</span>{" "}
                  ({formatTimecode(media.durationSec)}). File tidak diunggah ke server.
                </p>
                <label className="sr-focus mt-5 inline-flex min-h-11 items-center px-5 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] font-medium text-sm cursor-pointer">
                  Pilih File Video
                  <input
                    type="file"
                    accept="video/*,.mkv,.mp4,.webm,.mov"
                    onChange={handleSelectLocalFile}
                    className="sr-only"
                  />
                </label>
              </div>
            )}

            {showFloatingChat && recentOverlayMessages.length > 0 && (media || isScreenActive) && (
              <div className="pointer-events-none absolute left-3 bottom-14 sm:bottom-16 z-20 max-w-xs sm:max-w-sm flex flex-col gap-1.5">
                {recentOverlayMessages.map((msg, idx) => {
                  const ageMs = Math.max(0, overlayNow - msg.timestamp);
                  const isFading = ageMs >= OVERLAY_MSG_HOLD_MS;
                  const fadeProgress = isFading
                    ? Math.min(1, (ageMs - OVERLAY_MSG_HOLD_MS) / OVERLAY_MSG_FADE_MS)
                    : 0;
                  // Top (oldest) messages also carry a slightly softer opacity than the newest bottom message
                  const distFromBottom = recentOverlayMessages.length - 1 - idx;
                  const stackOpacity = Math.max(0.45, 1 - distFromBottom * 0.14);
                  const opacity = Number(((1 - fadeProgress) * stackOpacity).toFixed(2));
                  return (
                    <div
                      key={msg.id}
                      style={{
                        opacity,
                        transform: isFading ? "translateY(-6px)" : "translateY(0)",
                      }}
                      className="w-fit max-w-full px-3 py-1.5 rounded-[6px] bg-[var(--overlay-bg)] text-xs sm:text-sm text-[#F3F4F6] leading-snug transition-all duration-700 ease-out"
                    >
                      <span className="font-semibold text-[#E5A93B] mr-1.5">{msg.senderName}:</span>
                      <span className="break-words [overflow-wrap:anywhere]">{msg.text}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Transient floating emoji reactions (FR-11) */}
            <FloatingReactions items={reactions} />

            {/* Floating Face Cam Overlay (WebRTC P2P PiP, draggable & safe-width) */}
            {showCamOverlay && (localCamStream || Object.keys(remoteCamStreams).length > 0) && (
              <div
                ref={camOverlayRef}
                data-no-ptr="true"
                onPointerDown={handleCamPointerDown}
                onPointerMove={handleCamPointerMove}
                onPointerUp={handleCamPointerUp}
                onPointerCancel={handleCamPointerUp}
                style={
                  camPos
                    ? { left: `${camPos.x}px`, top: `${camPos.y}px` }
                    : isFullscreen
                      ? {
                          right: "12px",
                          top: "calc(max(env(safe-area-inset-top, 0px), 28px) + 68px)",
                        }
                      : isScreenActive
                        ? { right: "12px", top: "52px" }
                        : { right: "12px", top: "12px" }
                }
                className="absolute z-20 flex flex-col gap-2 touch-none"
              >
                {localCamStream && (
                  <FaceCamTile
                    stream={localCamStream}
                    label="Anda"
                    widthPx={effectiveCamWidth}
                    mirrored
                    onExpand={() => handleCamTileExpand("self")}
                  />
                )}
                {Object.entries(remoteCamStreams).map(([peerId, stream]) => {
                  const p = participants.find((item) => item.id === peerId);
                  return (
                    <FaceCamTile
                      key={peerId}
                      stream={stream}
                      label={p?.nickname ?? "Peserta"}
                      widthPx={effectiveCamWidth}
                      onExpand={() => handleCamTileExpand(peerId)}
                    />
                  );
                })}
              </div>
            )}

            {/* Full Cam Expanded View */}
            {expandedCamId === "self" && localCamStream && (
              <ExpandedCamView
                stream={localCamStream}
                label="Anda"
                mirrored
                onClose={() => setExpandedCamId(null)}
              />
            )}
            {expandedCamId && expandedCamId !== "self" && remoteCamStreams[expandedCamId] && (
              <ExpandedCamView
                stream={remoteCamStreams[expandedCamId]}
                label={participants.find((item) => item.id === expandedCamId)?.nickname ?? "Peserta"}
                onClose={() => setExpandedCamId(null)}
              />
            )}
          </div>

          {/* Playback Controls & Reaction Bar */}
          {!inPipMode && (
          <div className="px-3 sm:px-4 py-3 lg:min-h-[72px] bg-[var(--surface-panel)] border-b border-[var(--border)] lg:border-b-0 lg:border-t lg:border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <Button
                variant="secondary"
                size="icon"
                onClick={handleTogglePlay}
                disabled={!canControl || !media}
                aria-label={playback.isPlaying ? "Jeda video" : "Putar video"}
                title={canControl ? (playback.isPlaying ? "Jeda" : "Putar") : "Terkunci oleh host"}
              >
                {playback.isPlaying ? (
                  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
                  </svg>
                ) : (
                  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                )}
              </Button>

              <Button
                variant="secondary"
                size="icon"
                onClick={() => handleSeekRelative(-5)}
                disabled={!canControl || !media}
                aria-label="Mundur 5 detik"
                title="Mundur 5 detik"
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polygon points="11 19 2 12 11 5 11 19" />
                  <polygon points="22 19 13 12 22 5 22 19" />
                </svg>
              </Button>
              <Button
                variant="secondary"
                size="icon"
                onClick={() => handleSeekRelative(5)}
                disabled={!canControl || !media}
                aria-label="Maju 5 detik"
                title="Maju 5 detik"
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polygon points="13 19 22 12 13 5 13 19" />
                  <polygon points="2 19 11 12 2 5 2 19" />
                </svg>
              </Button>
              <div ref={volumePopoverRef} className="relative">
                <Button
                  variant="secondary"
                  size="icon"
                  onClick={() => setVolumeOpen((v) => !v)}
                  disabled={!media && !isScreenActive}
                  aria-label={`Volume ${isMuted || volume === 0 ? "0%" : `${volume}%`}`}
                  aria-expanded={volumeOpen}
                  title="Atur volume (tarik atas/bawah)"
                >
                  {isMuted || volume === 0 ? (
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M11 5L6 9H2v6h4l5 4V5z" />
                      <path d="M23 9l-6 6M17 9l6 6" />
                    </svg>
                  ) : (
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M11 5L6 9H2v6h4l5 4V5z" />
                      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                      {volume > 50 && <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />}
                    </svg>
                  )}
                </Button>

                {volumeOpen && (media || isScreenActive) && (
                  <div
                    role="dialog"
                    aria-label="Pengatur volume"
                    data-no-ptr="true"
                    className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-40 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 backdrop-blur-md px-2.5 py-3 shadow-xl flex flex-col items-center gap-2"
                  >
                    <span className="font-mono-time text-[11px] font-semibold text-[var(--text-primary)]">
                      {isMuted ? 0 : volume}%
                    </span>

                    <div
                      ref={volumeTrackRef}
                      role="slider"
                      tabIndex={0}
                      aria-label="Volume video"
                      aria-orientation="vertical"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={isMuted ? 0 : volume}
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        updateVolumeFromClientY(e.clientY);
                      }}
                      onPointerMove={(e) => {
                        if (e.buttons === 0 && e.pointerType === "mouse") return;
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          updateVolumeFromClientY(e.clientY);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "ArrowUp") {
                          e.preventDefault();
                          applyVolumePercent((isMuted ? 0 : volume) + 5);
                        } else if (e.key === "ArrowDown") {
                          e.preventDefault();
                          applyVolumePercent((isMuted ? 0 : volume) - 5);
                        }
                      }}
                      className="sr-focus relative h-28 w-8 flex items-center justify-center cursor-pointer touch-none select-none"
                    >
                      <div className="relative h-full w-2 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] overflow-hidden">
                        <div
                          style={{ height: `${isMuted ? 0 : volume}%` }}
                          className="absolute inset-x-0 bottom-0 rounded-full bg-[var(--accent)]"
                        />
                      </div>
                      <div
                        style={{ bottom: `calc(${isMuted ? 0 : volume}% - 8px)` }}
                        className="pointer-events-none absolute left-1/2 -translate-x-1/2 h-4 w-4 rounded-full bg-[var(--accent)] border-2 border-[var(--bg-surface)] shadow"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleToggleMute}
                      className="sr-focus text-[11px] px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] cursor-pointer"
                    >
                      {isMuted || volume === 0 ? "Nyala" : "Mute"}
                    </button>
                  </div>
                )}
              </div>

              <span className="font-mono-time text-xs sm:text-sm text-[var(--text-secondary)] px-1.5">
                {formatTimecode(localTime)}
                {localDuration > 0 ? ` / ${formatTimecode(localDuration)}` : ""}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 w-full sm:w-auto py-0.5">
              <div className="flex items-center gap-0.5 sm:gap-1">
                {ALLOWED_REACTIONS.slice(0, 6).map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => handleReactionClick(emoji)}
                    aria-label={`Kirim reaksi ${emoji}`}
                    className="sr-focus min-h-11 min-w-11 rounded-[6px] border border-transparent hover:border-[var(--border)] hover:bg-[var(--surface-hover)] flex items-center justify-center text-lg cursor-pointer shrink-0 transition-colors"
                  >
                    {emoji}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowFloatingChat((v) => !v)}
                  aria-pressed={showFloatingChat}
                >
                  <span className="sm:hidden">{showFloatingChat ? "Overlay: On" : "Overlay: Off"}</span>
                  <span className="hidden sm:inline">
                    {showFloatingChat ? "Sembunyikan Overlay" : "Tampilkan Overlay"}
                  </span>
                </Button>

                <Button
                  variant={theaterMode ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => setTheaterMode((v) => !v)}
                  aria-pressed={!theaterMode}
                  aria-label={theaterMode ? "Tampilkan menu dan obrolan" : "Sembunyikan menu dan obrolan"}
                >
                  {theaterMode
                    ? unreadChatCount > 0
                      ? `Menu & Chat (${unreadChatCount})`
                      : "Menu & Chat"
                    : "Tutup Menu"}
                </Button>

                <Button
                  variant={isLandscapeLocked ? "primary" : "secondary"}
                  size="icon"
                  onClick={handleToggleLandscape}
                  aria-pressed={isLandscapeLocked}
                  aria-label={isLandscapeLocked ? "Kembali ke orientasi otomatis" : "Putar ke mode landscape"}
                  title={isLandscapeLocked ? "Orientasi otomatis" : "Mode landscape"}
                >
                  <svg
                    aria-hidden="true"
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="2" y="7" width="20" height="10" rx="2" />
                    <path d="M18 12h.01" />
                  </svg>
                </Button>

                <Button
                  variant="secondary"
                  size="icon"
                  onClick={handleToggleFullscreen}
                  aria-label={isFullscreen ? "Keluar layar penuh" : "Layar penuh"}
                >
                  <svg
                    aria-hidden="true"
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                  </svg>
                </Button>
              </div>
            </div>
          </div>
          )}
        </section>

        {/* Right / Bottom Sidebar with Connected Tabs (R-58) */}
        {!theaterMode && !inPipMode && (
          <aside className="flex flex-col border-t md:border-t-0 md:border-l border-[var(--border)] bg-[var(--surface-panel)] min-h-0 h-full overflow-hidden">
            <ConnectedTabs
              ariaLabel="Panel ruang menonton"
              activeId={activeTab}
              onChange={(id) => setActiveTab(id as "chat" | "participants" | "media")}
              items={[
                { id: "chat", label: "Obrolan", badge: unreadChatCount > 0 ? unreadChatCount : undefined },
                { id: "participants", label: "Peserta", badge: participants.length },
                { id: "media", label: "Media" },
              ]}
            />

            {/* CHAT TAB */}
            {activeTab === "chat" && (
              <div
                role="tabpanel"
                id="tabpanel-chat"
                aria-labelledby="tab-chat"
                className="flex-1 flex flex-col min-h-0"
              >
                <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 flex flex-col gap-2">
                  {messages.length === 0 ? (
                    <div className="text-center py-6 text-sm text-[var(--text-secondary)]">
                      Belum ada pesan. Mulai obrolan dari kolom di bawah.
                    </div>
                  ) : (
                    messages.map((msg) => {
                      if (msg.isSystem) {
                        return (
                          <div key={msg.id} className="text-xs text-[var(--text-secondary)] text-center py-1">
                            {msg.text}
                          </div>
                        );
                      }
                      const isSelf = msg.senderId === selfId;
                      return (
                        <div
                          key={msg.id}
                          className={`max-w-[85%] w-fit rounded-lg border px-3 py-2 text-sm ${
                            isSelf
                              ? "ml-auto bg-[var(--accent-soft)] border-[var(--border-strong)]"
                              : "mr-auto bg-[var(--surface-card)] border-[var(--border)]"
                          }`}
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-semibold text-xs text-[var(--accent)]">
                              {msg.senderName}
                              {isSelf ? " (Anda)" : ""}
                            </span>
                          </div>
                          <p className="mt-1 text-[var(--text-primary)] break-words [overflow-wrap:anywhere] leading-snug">
                            {msg.text}
                          </p>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatEndRef} aria-hidden="true" />
                </div>

                {typingNames.length > 0 && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="px-3 sm:px-4 py-1.5 flex items-center gap-2 text-xs text-[var(--text-secondary)] bg-[var(--surface-panel)] border-t border-[var(--border-subtle)] shrink-0"
                  >
                    <span className="inline-flex items-center gap-1" aria-hidden="true">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] animate-bounce [animation-delay:-0.3s]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] animate-bounce [animation-delay:-0.15s]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] animate-bounce" />
                    </span>
                    <span className="truncate">
                      {typingNames.length === 1
                        ? `${typingNames[0]} sedang mengetik...`
                        : `${typingNames.slice(0, 2).join(", ")} sedang mengetik...`}
                    </span>
                  </div>
                )}

                {emojiPickerOpen && (
                  <div
                    role="group"
                    aria-label="Pilih emoji"
                    className="px-3 py-2 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] grid grid-cols-8 gap-1 shrink-0"
                  >
                    {CHAT_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => handleInsertEmoji(emoji)}
                        aria-label={`Sisipkan emoji ${emoji}`}
                        className="sr-focus min-h-9 rounded hover:bg-[var(--surface-hover)] text-lg cursor-pointer flex items-center justify-center"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={handleChatSubmit}
                  className="sr-safe-bottom px-3 sm:px-4 py-3 lg:min-h-[72px] border-t border-[var(--border-subtle)] bg-[var(--surface-card)] flex items-center gap-2 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => setEmojiPickerOpen((v) => !v)}
                    aria-label="Pilih emoji"
                    aria-expanded={emojiPickerOpen}
                    className="sr-focus min-h-11 min-w-11 rounded-[6px] border border-[var(--border)] bg-[var(--bg-elevated)] hover:bg-[var(--surface-hover)] text-lg cursor-pointer shrink-0 flex items-center justify-center"
                  >
                    😊
                  </button>
                  <label htmlFor="chat-input" className="sr-only">
                    Tulis pesan obrolan
                  </label>
                  <input
                    id="chat-input"
                    type="text"
                    maxLength={500}
                    value={chatInput}
                    onChange={(e) => handleChatInputChange(e.target.value)}
                    placeholder="Tulis pesan..."
                    className="sr-input flex-1 px-3 text-sm min-w-0"
                  />
                  <Button type="submit" variant="primary" size="sm" disabled={!chatInput.trim()}>
                    Kirim
                  </Button>
                </form>
              </div>
            )}

            {/* PARTICIPANTS TAB */}
            {activeTab === "participants" && (
              <div
                role="tabpanel"
                id="tabpanel-participants"
                aria-labelledby="tab-participants"
                className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5"
              >
                <ul className="space-y-2">
                  {participants.map((p) => (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-card)] text-sm"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          aria-hidden="true"
                          className="h-7 w-7 rounded-md bg-[var(--accent-soft)] text-[var(--accent)] font-semibold text-xs flex items-center justify-center shrink-0 uppercase"
                        >
                          {p.nickname.slice(0, 1)}
                        </span>
                        <span className="truncate font-medium">
                          {p.nickname}
                          {p.id === selfId ? " (Anda)" : ""}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 text-xs">
                        {p.inVoice && (
                          <span
                            className={`px-2 py-0.5 rounded ${
                              p.isMuted
                                ? "bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                                : "bg-[var(--status-synced-bg)] text-[var(--status-synced)]"
                            }`}
                          >
                            {p.isMuted ? "Dibisukan" : "Mic aktif"}
                          </span>
                        )}
                        {p.isHost && (
                          <span className="px-2 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                            Host
                          </span>
                        )}
                        {p.isBuffering && (
                          <span className="px-2 py-0.5 rounded bg-[var(--status-warn-bg)] text-[var(--status-warn)]">
                            Buffering
                          </span>
                        )}
                        {media?.adapter === "local-file" && p.localMediaMismatch && (
                          <span className="px-2 py-0.5 rounded bg-[var(--status-error-bg)] text-[var(--status-error)]">
                            Durasi beda
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="pt-4 border-t border-[var(--border)] space-y-3">
                  <h2 className="text-sm font-semibold">Obrolan Suara (Voice Chat)</h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Ngobrol langsung tanpa mengetik lewat WebRTC P2P. Suara Anda sendiri tidak diputar ulang ke perangkat Anda agar tidak menggema.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant={inVoice ? "danger" : "primary"}
                      size="sm"
                      className="flex-1"
                      onClick={() => void handleToggleVoice()}
                    >
                      {inVoice ? "Keluar Suara" : "Gabung Suara"}
                    </Button>
                    {inVoice && (
                      <Button variant="secondary" size="sm" onClick={toggleMicMute}>
                        {isMicMuted ? "Aktifkan Mic" : "Bisukan Mic"}
                      </Button>
                    )}
                    <Button
                      variant={inCam ? "danger" : "secondary"}
                      size="sm"
                      className="w-full"
                      onClick={() => void handleToggleCam()}
                    >
                      {inCam ? "Matikan Kamera" : "Nyalakan Kamera"}
                    </Button>
                  </div>
                  {voiceFeedback && (
                    <p
                      role="alert"
                      className="rounded-[6px] border border-[var(--status-error-border)] bg-[var(--status-error-bg)] px-3 py-2 text-xs text-[var(--status-error)]"
                    >
                      {voiceFeedback}
                    </p>
                  )}
                  <ToggleSwitch
                    id="setting-cam-overlay"
                    checked={showCamOverlay}
                    onChange={setShowCamOverlay}
                    label="Tampilkan Overlay Kamera"
                    description="Geser kamera ke posisi mana saja di layar. Ketuk untuk mode penuh."
                  />
                  {showCamOverlay && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="cam-width-slider"
                          className="text-xs font-medium text-[var(--text-secondary)]"
                        >
                          Ukuran overlay kamera
                        </label>
                        <span className="text-xs font-mono text-[var(--text-primary)]">
                          {effectiveCamWidth}px
                        </span>
                      </div>
                      <input
                        id="cam-width-slider"
                        type="range"
                        min={CAM_OVERLAY_MIN_WIDTH}
                        max={maxSafeCamWidth}
                        step={4}
                        value={effectiveCamWidth}
                        onChange={(e) => setCamOverlayWidth(Number(e.target.value))}
                        className="w-full accent-[var(--accent-primary)] cursor-pointer"
                      />
                      <div className="grid grid-cols-3 gap-2">
                        {(
                          [
                            { id: "sm", label: "Kecil" },
                            { id: "md", label: "Sedang" },
                            { id: "lg", label: "Besar" },
                          ] as const
                        ).map((opt) => {
                          const targetWidth = Math.min(CAM_OVERLAY_PRESETS[opt.id], maxSafeCamWidth);
                          const active = Math.abs(effectiveCamWidth - targetWidth) <= 6;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setCamOverlayWidth(targetWidth)}
                              className={`sr-focus min-h-11 rounded-[6px] border text-xs font-medium cursor-pointer transition-colors ${
                                active
                                  ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        {isScreenActive
                          ? `Batas aman saat screen share aktif: maks. ${maxSafeCamWidth}px agar layar tidak tertutup.`
                          : `Batas aman saat ini: maks. ${maxSafeCamWidth}px.`}
                      </p>
                      {camPos && (
                        <Button
                          variant="secondary"
                          size="sm"
                          className="w-full"
                          onClick={() => setCamPos(null)}
                        >
                          Reset Posisi Kamera
                        </Button>
                      )}
                    </div>
                  )}
                  <ToggleSwitch
                    id="setting-auto-ducking"
                    checked={autoDucking}
                    onChange={setAutoDucking}
                    label="Auto-Ducking"
                    description="Volume film otomatis mengecil ke 30% saat ada yang berbicara."
                  />
                </div>

                <div className="pt-4 border-t border-[var(--border)] space-y-2">
                  <h2 className="text-sm font-semibold">Versi Aplikasi</h2>
                  <p className="text-xs text-[var(--text-secondary)]">LDR Room v{APP_VERSION}</p>
                  {isNativeAndroidApp() && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      onClick={requestManualUpdateCheck}
                    >
                      Cek Pembaruan
                    </Button>
                  )}
                </div>

                {isHost && (
                  <div className="pt-4 border-t border-[var(--border)] space-y-3">
                    <h2 className="text-sm font-semibold">Pengaturan Host</h2>
                    <ToggleSwitch
                      id="setting-democracy"
                      checked={settings.controlMode === "democracy"}
                      onChange={(checked) =>
                        sendSettings({ controlMode: checked ? "democracy" : "host-only" })
                      }
                      label="Mode Demokrasi"
                      description="Izinkan semua peserta menekan putar, jeda, dan geser waktu."
                    />
                    <ToggleSwitch
                      id="setting-wait-buffering"
                      checked={settings.waitForBuffering}
                      onChange={(checked) => sendSettings({ waitForBuffering: checked })}
                      label="Tunggu peserta buffering"
                      description="Tampilkan status tunggu saat ada koneksi yang lambat."
                    />
                  </div>
                )}
              </div>
            )}

            {/* MEDIA & SUBTITLE TAB */}
            {activeTab === "media" && (
              <div
                role="tabpanel"
                id="tabpanel-media"
                aria-labelledby="tab-media"
                className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5"
              >
                {mediaFeedback && (
                  <div className="rounded-lg border border-[var(--border-strong)] bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--text-primary)]">
                    {mediaFeedback}
                  </div>
                )}
                {mediaError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-[var(--status-error-border)] bg-[var(--status-error-bg)] px-3 py-2 text-xs text-[var(--status-error)]"
                  >
                    {mediaError}
                  </div>
                )}

                {pendingShared && (
                  <div className="rounded-lg border border-[var(--accent-primary)]/50 bg-[var(--accent-soft)] p-3 space-y-2">
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      Tautan dari Share App siap dimuat
                    </p>
                    <p className="text-[11px] text-[var(--text-secondary)] truncate font-mono-time">
                      {pendingShared.title ?? pendingShared.url}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={!canControl}
                        onClick={async () => {
                          setMediaError(null);
                          const rawUrl = pendingShared.url;
                          if (contentSafetyEnabled) {
                            const alert = analyzeMediaSafety({ url: rawUrl, title: pendingShared.title });
                            if (alert) {
                              triggerContentSafetyAlert(alert, false);
                              setMediaError(`${alert.title} — ${alert.reason}`);
                              return;
                            }
                          }
                          const resolved = await resolveMediaWithTitle(rawUrl);
                          if (!resolved) {
                            setMediaError("Tautan yang dibagikan belum dikenali.");
                            return;
                          }
                          sendMedia(resolved.media);
                          setMediaFeedback(`${resolved.media.title} dimuat untuk seluruh peserta.`);
                          clearPendingSharedMedia();
                          setPendingShared(null);
                        }}
                      >
                        Putar Sekarang
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={!canControl}
                        onClick={async () => {
                          setMediaError(null);
                          const rawUrl = pendingShared.url;
                          if (contentSafetyEnabled) {
                            const alert = analyzeMediaSafety({ url: rawUrl, title: pendingShared.title });
                            if (alert) {
                              triggerContentSafetyAlert(alert, false);
                              setMediaError(`${alert.title} — ${alert.reason}`);
                              return;
                            }
                          }
                          const resolved = await resolveMediaWithTitle(rawUrl);
                          if (!resolved) {
                            setMediaError("Tautan yang dibagikan belum dikenali.");
                            return;
                          }
                          addToPlaylist(resolved.media);
                          setMediaFeedback(`"${resolved.media.title}" ditambahkan ke playlist.`);
                          clearPendingSharedMedia();
                          setPendingShared(null);
                        }}
                      >
                        + Playlist
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          clearPendingSharedMedia();
                          setPendingShared(null);
                        }}
                      >
                        Tutup
                      </Button>
                    </div>
                  </div>
                )}

                <form onSubmit={handleLoadYouTube} className="space-y-2.5">
                  <label htmlFor="youtube-url-input" className="block text-sm font-semibold">
                    Tautan YouTube, Vimeo, atau Stream (.mp4 / .m3u8)
                  </label>
                  <input
                    id="youtube-url-input"
                    type="text"
                    value={youtubeUrl}
                    onChange={(e) => setYoutubeUrl(e.target.value)}
                    disabled={!canControl}
                    placeholder="https://... (YouTube, Vimeo, MP4, atau HLS)"
                    className="sr-input w-full px-3 text-sm"
                  />
                  <div className="flex gap-2">
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      className="flex-1"
                      disabled={!canControl || resolvingMedia}
                    >
                      {resolvingMedia ? "Memuat..." : "Muat Video"}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!canControl || resolvingMedia}
                      onClick={() => void handleAddToPlaylist()}
                    >
                      + Playlist
                    </Button>
                  </div>
                </form>

                {/* YouTube Search & Account Browser (OAuth 2.0 + Data API v3) */}
                <YouTubeBrowserPanel
                  canControl={canControl}
                  onPlayVideo={(video: YouTubeVideoItem) => {
                    setMediaError(null);
                    setMediaFeedback(null);
                    if (contentSafetyEnabled) {
                      const alert = analyzeMediaSafety({
                        url: `https://www.youtube.com/watch?v=${video.videoId}`,
                        title: video.title,
                      });
                      if (alert) {
                        triggerContentSafetyAlert(alert, false);
                        setMediaError(`${alert.title} — ${alert.reason}`);
                        return;
                      }
                    }
                    sendMedia({
                      adapter: "youtube",
                      mediaId: video.videoId,
                      title: video.title,
                      durationSec: 0,
                    });
                    setMediaFeedback(`"${video.title}" dimuat untuk seluruh peserta.`);
                  }}
                  onAddToPlaylist={(video: YouTubeVideoItem) => {
                    setMediaError(null);
                    setMediaFeedback(null);
                    if (contentSafetyEnabled) {
                      const alert = analyzeMediaSafety({
                        url: `https://www.youtube.com/watch?v=${video.videoId}`,
                        title: video.title,
                      });
                      if (alert) {
                        triggerContentSafetyAlert(alert, false);
                        setMediaError(`${alert.title} — ${alert.reason}`);
                        return;
                      }
                    }
                    const isDuplicate = playlist.some(
                      (item) =>
                        item.media.adapter === "youtube" &&
                        item.media.mediaId === video.videoId
                    );
                    if (isDuplicate) {
                      setMediaError("Video tersebut sudah ada di dalam playlist.");
                      return;
                    }
                    addToPlaylist({
                      adapter: "youtube",
                      mediaId: video.videoId,
                      title: video.title,
                      durationSec: 0,
                    });
                    setMediaFeedback(`"${video.title}" ditambahkan ke playlist.`);
                  }}
                />

                {/* Synced Room Playlist (auto-plays next video when current finishes) */}
                <div className="pt-4 border-t border-[var(--border)] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">
                      Playlist Antrian ({playlist.length})
                    </h2>
                    {canControl && playlist.length > 0 && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={playNextFromPlaylist}
                      >
                        Berikutnya
                      </Button>
                    )}
                  </div>
                  {playlist.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)]">
                      Belum ada antrian video. Tempel tautan di atas lalu tekan{" "}
                      <span className="font-medium text-[var(--text-primary)]">+ Playlist</span>{" "}
                      agar video berikutnya terputar otomatis saat video selesai.
                    </p>
                  ) : (
                    <ul className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {playlist.map((item, idx) => {
                        const isCurrent =
                          media?.adapter === item.media.adapter &&
                          media?.mediaId === item.media.mediaId;
                        return (
                          <li
                            key={item.id}
                            className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 ${
                              isCurrent
                                ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                                : "border-[var(--border)] bg-[var(--surface-card)]"
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium truncate text-[var(--text-primary)]">
                                {idx + 1}. {item.media.title ?? "Video"}
                              </p>
                              <p className="text-[11px] text-[var(--text-secondary)] truncate">
                                {isCurrent ? "Sedang diputar · " : ""}
                                {item.media.adapter} · oleh {item.addedBy}
                              </p>
                            </div>
                            {canControl && (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => playPlaylistItem(item.id)}
                                  aria-label={`Putar ${item.media.title ?? "video"}`}
                                  className="sr-focus min-h-8 px-2 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--surface-hover)] text-[11px] font-medium cursor-pointer"
                                >
                                  {isCurrent ? "Ulang" : "Putar"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeFromPlaylist(item.id)}
                                  aria-label={`Hapus ${item.media.title ?? "video"}`}
                                  className="sr-focus min-h-8 min-w-8 rounded border border-[var(--status-error-border)] bg-[var(--status-error-bg)] text-[var(--status-error)] text-xs font-semibold cursor-pointer"
                                >
                                  ×
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <div className="pt-4 border-t border-[var(--border)] space-y-2.5">
                  <h2 className="text-sm font-semibold">Bagikan Layar (WebRTC P2P)</h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Buka website atau tab video apa pun di browser laptop, lalu bagikan layar dan
                    audionya secara langsung ke seluruh peserta ruang.
                  </p>
                  <ToggleSwitch
                    id="setting-content-safety"
                    checked={contentSafetyEnabled}
                    onChange={setContentSafetyEnabled}
                    label="Pelindung Konten Ilegal & NSFW"
                    description="Memblokir otomatis konten dewasa/pornografi, judi online, narkoba, kekerasan ekstrem, dan tautan berbahaya di layar maupun media."
                  />
                  {contentSafetyEnabled && (
                    <p
                      role="status"
                      className={`rounded-[6px] border px-2.5 py-1.5 text-[11px] ${
                        contentSafetyAlert
                          ? "border-[var(--status-error-border)] bg-[var(--status-error-bg)] text-[var(--status-error)] font-medium"
                          : "border-[var(--status-ok)] bg-[var(--status-ok-bg)] text-[var(--text-primary)]"
                      }`}
                    >
                      {contentSafetyAlert
                        ? `Terblokir: ${contentSafetyAlert.reason}`
                        : isScreenActive
                          ? "Pelindung aktif · Memindai visual & teks layar secara lokal."
                          : "Pelindung aktif · Tautan media & layar bersama terlindungi."}
                    </p>
                  )}
                  {screenShareCapable ? (
                    <div className="space-y-2.5">
                      <ToggleSwitch
                        id="setting-privacy-blur"
                        checked={privacyBlurEnabled}
                        onChange={setPrivacyBlurEnabled}
                        disabled={isSelfSharing}
                        label="Sensor Privasi Otomatis (OCR)"
                        description="Memindai lokal di perangkat host untuk mem-blur nomor HP, email, NIK, kartu, OTP, dan password (±1 detik)."
                      />
                      {isSelfSharing && privacyBlurEnabled && ocrStatus.state !== "idle" && (
                        <p
                          role="status"
                          className={`rounded-[6px] border px-2.5 py-1.5 text-[11px] ${
                            ocrStatus.state === "error"
                              ? "border-[var(--status-error-border)] bg-[var(--status-error-bg)] text-[var(--status-error)]"
                              : ocrStatus.redactedCount > 0
                                ? "border-[var(--status-ok)] bg-[var(--status-ok-bg)] text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {ocrStatus.state === "loading" && "OCR: Memuat engine pemindai..."}
                          {ocrStatus.state === "active" &&
                            `OCR aktif · ${ocrStatus.wordCount} kata terbaca · ${ocrStatus.redactedCount} area diblur`}
                          {ocrStatus.state === "error" &&
                            `OCR gagal: ${ocrStatus.errorMessage ?? "kesalahan tidak diketahui"}`}
                        </p>
                      )}
                      <Button
                        type="button"
                        variant={isSelfSharing ? "danger" : "secondary"}
                        size="sm"
                        className="w-full"
                        disabled={!canControl && !isSelfSharing}
                        onClick={() => void handleToggleScreenShare()}
                      >
                        {isSelfSharing ? "Hentikan Berbagi Layar" : "Bagikan Layar / Tab"}
                      </Button>
                    </div>
                  ) : (
                    <p className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                      Berbagi layar dimulai dari browser desktop (Chrome, Edge, atau Firefox). Di HP
                      Android, Anda tetap dapat menonton layar yang dibagikan host.
                    </p>
                  )}
                </div>

                <div className="pt-4 border-t border-[var(--border)] space-y-2.5">
                  <h2 className="text-sm font-semibold">File Video Lokal</h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Video diputar langsung dari perangkat Anda dan tidak diunggah ke server.
                    Disarankan MP4 atau WebM.
                  </p>
                  <label className="relative overflow-hidden sr-focus flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-card)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)] text-sm font-medium cursor-pointer transition-colors">
                    Pilih File Video Lokal
                    <input
                      type="file"
                      accept="video/*,.mkv,.mp4,.webm,.mov"
                      onChange={handleSelectLocalFile}
                      className="sr-only"
                    />
                  </label>
                </div>

                {isHost && (
                  <div className="pt-4 border-t border-[var(--border)] space-y-2.5">
                    <h2 className="text-sm font-semibold">Sinkronisasi Subtitle</h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Pilih file .srt atau .vtt (maksimal 512 KB). File .srt dikonversi otomatis
                      menjadi WebVTT lalu disiarkan ke peserta.
                    </p>
                    <label className="relative overflow-hidden sr-focus flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-card)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)] text-sm font-medium cursor-pointer transition-colors">
                      Bagikan Subtitle (.srt / .vtt)
                      <input
                        type="file"
                        accept=".srt,.vtt"
                        onChange={handleSelectSubtitle}
                        className="sr-only"
                      />
                    </label>
                    {subtitle && (
                      <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] pt-1">
                        <span className="truncate">Aktif: {subtitle.label}</span>
                        <button
                          type="button"
                          onClick={clearSubtitle}
                          className="sr-focus text-[var(--status-error)] underline cursor-pointer shrink-0"
                        >
                          Hapus
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </main>

      <ShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        roomId={roomId}
        hasPin={settings.hasPin}
      />

      <Modal
        open={endConfirmOpen}
        onClose={() => setEndConfirmOpen(false)}
        title="Akhiri siaran ruang ini?"
        description="Semua peserta yang bergabung akan melihat pemberitahuan bahwa host telah mematikan siaran, dan ruang langsung dihapus dari memori server."
      >
        <div className="flex flex-col sm:flex-row gap-2">
          <Button
            variant="danger"
            className="flex-1"
            onClick={() => {
              setEndConfirmOpen(false);
              endRoom();
              clearLastRoomSession();
              clearPublicShareUrl();
              void stopNativeStandaloneHost();
            }}
          >
            Ya, Akhiri Siaran
          </Button>
          <Button variant="secondary" onClick={() => setEndConfirmOpen(false)}>
            Batal
          </Button>
        </div>
      </Modal>
    </div>
  );
}
