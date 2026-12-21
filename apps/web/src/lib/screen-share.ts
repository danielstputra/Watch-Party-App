import type { RtcSignalPayload } from "@syncroom/protocol";
import type { ContentSafetyAlert } from "./content-safety.js";
import { PrivacyBlurPipeline, type OcrStatus } from "./privacy-ocr.js";

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

export interface ScreenShareCallbacks {
  sendSignal: (targetId: string, signal: RtcSignalPayload) => void;
  onRemoteStream: (stream: MediaStream | null) => void;
  onLocalStopped: () => void;
  onOcrStatus?: (status: OcrStatus) => void;
  onSafetyAlert?: (alert: ContentSafetyAlert) => void;
}

export function isScreenShareSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function" &&
    typeof RTCPeerConnection === "function"
  );
}

/**
 * WebRTC Mesh P2P screen sharing manager with Trickle ICE and automatic ICE restart
 * after 4 seconds in `disconnected` state (per ARCHITECTURE.md Section 5).
 */
export class ScreenShareManager {
  private readonly callbacks: ScreenShareCallbacks;
  private localStream: MediaStream | null = null;
  private privacyPipeline: PrivacyBlurPipeline | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private restartTimers = new Map<string, number>();

  constructor(callbacks: ScreenShareCallbacks) {
    this.callbacks = callbacks;
  }

  getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  async startLocalShare(
    enablePrivacyBlur = false,
    enableContentSafety = true
  ): Promise<MediaStream> {
    if (!isScreenShareSupported()) {
      throw new Error(
        "Berbagi layar tidak didukung di browser/perangkat ini. Gunakan browser desktop (Chrome, Edge, atau Firefox)."
      );
    }

    let rawStream: MediaStream;
    try {
      rawStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30, max: 30 },
        },
        audio: true,
      });
    } catch {
      rawStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
    }

    const rawVideoTrack = rawStream.getVideoTracks()[0];
    if (rawVideoTrack) {
      rawVideoTrack.onended = () => {
        this.stopLocalShare();
        this.callbacks.onLocalStopped();
      };
    }

    let streamToShare = rawStream;
    if (enablePrivacyBlur || enableContentSafety) {
      const pipeline = new PrivacyBlurPipeline(rawStream, {
        enablePrivacyBlur,
        enableContentSafety,
        onStatusChange: this.callbacks.onOcrStatus,
        onSafetyAlert: this.callbacks.onSafetyAlert,
      });
      this.privacyPipeline = pipeline;
      streamToShare = await pipeline.start();
    }

    this.localStream = streamToShare;
    return streamToShare;
  }

  clearSafetyBlock(withCooldownMs = 0): void {
    this.privacyPipeline?.clearSafetyBlock(withCooldownMs);
  }

  stopLocalShare(): void {
    if (this.privacyPipeline) {
      this.privacyPipeline.stop();
      this.privacyPipeline = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }
    this.closeAllPeers();
  }

  private clearRestartTimer(peerId: string): void {
    const existing = this.restartTimers.get(peerId);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      this.restartTimers.delete(peerId);
    }
  }

  private createPeer(peerId: string): RTCPeerConnection {
    this.closePeer(peerId);
    const pc = new RTCPeerConnection(RTC_CONFIG);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.callbacks.sendSignal(peerId, {
          kind: "ice-candidate",
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
        });
      }
    };

    pc.ontrack = (event) => {
      const stream = event.streams[0];
      if (stream) {
        this.callbacks.onRemoteStream(stream);
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "disconnected") {
        this.clearRestartTimer(peerId);
        const timer = window.setTimeout(() => {
          if (pc.connectionState === "disconnected" && typeof pc.restartIce === "function") {
            pc.restartIce();
          }
        }, 4000);
        this.restartTimers.set(peerId, timer);
      } else if (pc.connectionState === "connected") {
        this.clearRestartTimer(peerId);
      } else if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        this.clearRestartTimer(peerId);
      }
    };

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        if (this.localStream) {
          pc.addTrack(track, this.localStream);
        }
      });
    }

    this.peers.set(peerId, pc);
    return pc;
  }

  async callPeer(peerId: string): Promise<void> {
    if (!this.localStream) return;
    const pc = this.createPeer(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (offer.sdp) {
      this.callbacks.sendSignal(peerId, {
        kind: "offer",
        sdp: offer.sdp,
      });
    }
  }

  async handleSignal(fromId: string, signal: RtcSignalPayload): Promise<void> {
    if (signal.kind === "offer") {
      const pc = this.createPeer(fromId);
      await pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (answer.sdp) {
        this.callbacks.sendSignal(fromId, {
          kind: "answer",
          sdp: answer.sdp,
        });
      }
    } else if (signal.kind === "answer") {
      const pc = this.peers.get(fromId);
      if (!pc) return;
      await pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
    } else if (signal.kind === "ice-candidate") {
      const pc = this.peers.get(fromId);
      if (!pc) return;
      try {
        await pc.addIceCandidate({
          candidate: signal.candidate,
          sdpMid: signal.sdpMid ?? undefined,
          sdpMLineIndex: signal.sdpMLineIndex ?? undefined,
        });
      } catch {
        // Ignore late or duplicate ICE candidates
      }
    }
  }

  closePeer(peerId: string): void {
    this.clearRestartTimer(peerId);
    const existing = this.peers.get(peerId);
    if (existing) {
      existing.onicecandidate = null;
      existing.ontrack = null;
      existing.onconnectionstatechange = null;
      existing.close();
      this.peers.delete(peerId);
    }
  }

  closeAllPeers(): void {
    for (const peerId of Array.from(this.peers.keys())) {
      this.closePeer(peerId);
    }
    this.callbacks.onRemoteStream(null);
  }
}
