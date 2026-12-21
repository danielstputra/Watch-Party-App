import type { RtcSignalPayload } from "@syncroom/protocol";
import { getRtcConfig } from "./ice-config.js";

export interface FaceCamCallbacks {
  sendSignal: (targetId: string, signal: RtcSignalPayload) => void;
  onRemoteStreamsChange: (streams: Record<string, MediaStream>) => void;
}

export function isFaceCamSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof RTCPeerConnection === "function"
  );
}

/**
 * Lightweight video-only WebRTC Mesh P2P manager for floating face-cam overlays.
 * Uses 320x180@24fps so watch-party video playback and voice chat stay smooth.
 *
 * Signals per peer are processed strictly in order and ICE candidates that arrive
 * before the remote description are queued, so candidates are never lost.
 */
export class FaceCamManager {
  private readonly callbacks: FaceCamCallbacks;
  private localStream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private remoteStreams = new Map<string, MediaStream>();
  private restartTimers = new Map<string, number>();
  private pendingCandidates = new Map<string, RTCIceCandidateInit[]>();
  private signalChains = new Map<string, Promise<void>>();

  constructor(callbacks: FaceCamCallbacks) {
    this.callbacks = callbacks;
  }

  getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  private emitRemoteStreams(): void {
    const record: Record<string, MediaStream> = {};
    for (const [peerId, stream] of this.remoteStreams.entries()) {
      record[peerId] = stream;
    }
    this.callbacks.onRemoteStreamsChange(record);
  }

  async startLocalCam(): Promise<MediaStream> {
    if (!isFaceCamSupported()) {
      throw new Error("Kamera tidak didukung pada browser/perangkat ini.");
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 320, max: 640 },
        height: { ideal: 180, max: 360 },
        frameRate: { ideal: 24, max: 24 },
        facingMode: "user",
      },
      audio: false,
    });
    this.localStream = stream;
    return stream;
  }

  /**
   * Stops the local camera. Returns the peer ids whose remote cams we were still
   * receiving, so the caller can re-open receive-only connections to them.
   */
  stopLocalCam(): string[] {
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }
    const toRecover = Array.from(this.remoteStreams.keys());
    for (const peerId of Array.from(this.peers.keys())) {
      this.closePeer(peerId);
    }
    this.remoteStreams.clear();
    this.emitRemoteStreams();
    return toRecover;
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
    const pc = new RTCPeerConnection(getRtcConfig());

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
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      this.remoteStreams.set(peerId, stream);
      this.emitRemoteStreams();
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "disconnected" || pc.connectionState === "failed") {
        this.clearRestartTimer(peerId);
        const timer = window.setTimeout(
          () => {
            if (
              (pc.connectionState === "disconnected" || pc.connectionState === "failed") &&
              typeof pc.restartIce === "function"
            ) {
              pc.restartIce();
            }
          },
          pc.connectionState === "failed" ? 500 : 4000
        );
        this.restartTimers.set(peerId, timer);
      } else if (pc.connectionState === "connected" || pc.connectionState === "closed") {
        this.clearRestartTimer(peerId);
      }
    };

    if (this.localStream) {
      this.localStream.getVideoTracks().forEach((track) => {
        if (this.localStream) {
          pc.addTrack(track, this.localStream);
        }
      });
    }

    this.peers.set(peerId, pc);
    return pc;
  }

  async callPeer(peerId: string): Promise<void> {
    const pc = this.createPeer(peerId);
    if (!this.localStream) {
      // Receive-only connection (we have no camera but want to see theirs)
      pc.addTransceiver("video", { direction: "recvonly" });
    }
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (offer.sdp) {
      this.callbacks.sendSignal(peerId, { kind: "offer", sdp: offer.sdp });
    }
  }

  handleSignal(fromId: string, signal: RtcSignalPayload): Promise<void> {
    const previous = this.signalChains.get(fromId) ?? Promise.resolve();
    const next = previous
      .then(() => this.processSignal(fromId, signal))
      .catch(() => undefined);
    this.signalChains.set(fromId, next);
    return next;
  }

  private async flushPendingCandidates(peerId: string, pc: RTCPeerConnection): Promise<void> {
    const queued = this.pendingCandidates.get(peerId);
    if (!queued || queued.length === 0) return;
    this.pendingCandidates.delete(peerId);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // Ignore stale candidates
      }
    }
  }

  private async processSignal(fromId: string, signal: RtcSignalPayload): Promise<void> {
    if (signal.kind === "offer") {
      const pc = this.createPeer(fromId);
      await pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
      await this.flushPendingCandidates(fromId, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (answer.sdp) {
        this.callbacks.sendSignal(fromId, { kind: "answer", sdp: answer.sdp });
      }
    } else if (signal.kind === "answer") {
      const pc = this.peers.get(fromId);
      if (!pc || pc.signalingState !== "have-local-offer") return;
      await pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
      await this.flushPendingCandidates(fromId, pc);
    } else if (signal.kind === "ice-candidate") {
      const init: RTCIceCandidateInit = {
        candidate: signal.candidate,
        sdpMid: signal.sdpMid ?? undefined,
        sdpMLineIndex: signal.sdpMLineIndex ?? undefined,
      };
      const pc = this.peers.get(fromId);
      if (!pc || !pc.remoteDescription) {
        const list = this.pendingCandidates.get(fromId) ?? [];
        list.push(init);
        this.pendingCandidates.set(fromId, list);
        return;
      }
      try {
        await pc.addIceCandidate(init);
      } catch {
        // Ignore late or duplicate ICE candidates
      }
    }
  }

  closePeer(peerId: string): void {
    this.clearRestartTimer(peerId);
    this.pendingCandidates.delete(peerId);
    const hadRemote = this.remoteStreams.delete(peerId);
    const existing = this.peers.get(peerId);
    if (existing) {
      existing.onicecandidate = null;
      existing.ontrack = null;
      existing.onconnectionstatechange = null;
      existing.close();
      this.peers.delete(peerId);
    }
    if (hadRemote) {
      this.emitRemoteStreams();
    }
  }
}
