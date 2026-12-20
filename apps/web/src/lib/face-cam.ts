import type { RtcSignalPayload } from "@syncroom/protocol";

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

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
 */
export class FaceCamManager {
  private readonly callbacks: FaceCamCallbacks;
  private localStream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private remoteStreams = new Map<string, MediaStream>();
  private restartTimers = new Map<string, number>();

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

  stopLocalCam(): void {
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }
    for (const peerId of Array.from(this.peers.keys())) {
      this.closePeer(peerId);
    }
    this.remoteStreams.clear();
    this.emitRemoteStreams();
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
      if (!stream) return;
      this.remoteStreams.set(peerId, stream);
      this.emitRemoteStreams();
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
      } else if (
        pc.connectionState === "connected" ||
        pc.connectionState === "failed" ||
        pc.connectionState === "closed"
      ) {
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
    if (!this.localStream) return;
    const pc = this.createPeer(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (offer.sdp) {
      this.callbacks.sendSignal(peerId, { kind: "offer", sdp: offer.sdp });
    }
  }

  async handleSignal(fromId: string, signal: RtcSignalPayload): Promise<void> {
    if (signal.kind === "offer") {
      const pc = this.createPeer(fromId);
      await pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (answer.sdp) {
        this.callbacks.sendSignal(fromId, { kind: "answer", sdp: answer.sdp });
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
