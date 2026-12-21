import type { RtcSignalPayload } from "@syncroom/protocol";

import { getRtcConfig } from "./ice-config.js";

export interface VoiceChatCallbacks {
  sendSignal: (targetId: string, signal: RtcSignalPayload) => void;
  onSpeakingChange: (isAnyoneSpeaking: boolean) => void;
}

export function isVoiceChatSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof RTCPeerConnection === "function"
  );
}

/**
 * WebRTC Mesh P2P Voice Chat manager with Trickle ICE, 4-second ICE restart,
 * and RMS voice-activity detection for Auto-Ducking.
 */
export class VoiceChatManager {
  private readonly callbacks: VoiceChatCallbacks;
  private localStream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private audioEls = new Map<string, HTMLAudioElement>();
  private restartTimers = new Map<string, number>();
  private pendingCandidates = new Map<string, RTCIceCandidateInit[]>();
  private signalChains = new Map<string, Promise<void>>();
  private audioCtx: AudioContext | null = null;
  private analysers = new Map<string, AnalyserNode>();
  private vadTimer: number | null = null;
  private isMuted = false;
  private lastSpeaking = false;
  private unlockBound = false;

  constructor(callbacks: VoiceChatCallbacks) {
    this.callbacks = callbacks;
  }

  isJoined(): boolean {
    return this.localStream !== null;
  }

  async join(): Promise<void> {
    if (!isVoiceChatSupported()) {
      throw new Error("Obrolan suara tidak didukung pada browser/perangkat ini.");
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    this.localStream = stream;
    this.isMuted = false;
    const ctx = this.ensureAudioContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    this.startVadLoop();
  }

  setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((track) => {
        track.enabled = !muted;
      });
    }
  }

  getMuted(): boolean {
    return this.isMuted;
  }

  /**
   * Stops local microphone transmission. Returns peer IDs that had active
   * connections so the caller can re-open receive-only links to remaining speakers.
   */
  leave(keepAudioContext = false): string[] {
    this.stopVadLoop();
    this.unbindUnlockListener();
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }
    const connectedIds = Array.from(this.peers.keys());
    for (const peerId of connectedIds) {
      this.closePeer(peerId);
    }
    this.analysers.clear();
    if (!keepAudioContext && this.audioCtx) {
      void this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }
    if (this.lastSpeaking) {
      this.lastSpeaking = false;
      this.callbacks.onSpeakingChange(false);
    }
    return connectedIds;
  }

  private handleUserGestureUnlock = (): void => {
    this.unbindUnlockListener();
    if (this.audioCtx && this.audioCtx.state === "suspended") {
      void this.audioCtx.resume().catch(() => undefined);
    }
    for (const audio of this.audioEls.values()) {
      void audio.play().catch(() => undefined);
    }
  };

  private bindUnlockListener(): void {
    if (this.unlockBound || typeof window === "undefined") return;
    this.unlockBound = true;
    window.addEventListener("pointerdown", this.handleUserGestureUnlock, { passive: true });
    window.addEventListener("keydown", this.handleUserGestureUnlock, { passive: true });
  }

  private unbindUnlockListener(): void {
    if (!this.unlockBound || typeof window === "undefined") return;
    this.unlockBound = false;
    window.removeEventListener("pointerdown", this.handleUserGestureUnlock);
    window.removeEventListener("keydown", this.handleUserGestureUnlock);
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.audioCtx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.audioCtx = new Ctor();
      } catch {
        return null;
      }
    }
    return this.audioCtx;
  }

  private attachAnalyser(peerId: string, stream: MediaStream): void {
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    try {
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      this.analysers.set(peerId, analyser);
    } catch {
      // Auto-ducking is optional; never disrupt voice playback
    }
  }

  private startVadLoop(): void {
    this.stopVadLoop();
    const buf = new Uint8Array(128);
    this.vadTimer = window.setInterval(() => {
      let speaking = false;
      for (const analyser of this.analysers.values()) {
        analyser.getByteFrequencyData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i += 1) {
          sum += buf[i] ?? 0;
        }
        if (sum / buf.length > 22) {
          speaking = true;
          break;
        }
      }
      if (speaking !== this.lastSpeaking) {
        this.lastSpeaking = speaking;
        this.callbacks.onSpeakingChange(speaking);
      }
    }, 250);
  }

  private stopVadLoop(): void {
    if (this.vadTimer !== null) {
      window.clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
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
      let audio = this.audioEls.get(peerId);
      if (!audio) {
        audio = document.createElement("audio");
        audio.autoplay = true;
        audio.muted = false;
        audio.volume = 1.0;
        audio.style.display = "none";
        audio.setAttribute("playsinline", "true");
        document.body.appendChild(audio);
        this.audioEls.set(peerId, audio);
      }
      audio.srcObject = stream;
      void audio.play().catch(() => {
        // Browser autoplay policy blocked audio; retry on next tap/keypress
        this.bindUnlockListener();
      });
      this.attachAnalyser(peerId, stream);
      this.startVadLoop();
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
      this.localStream.getAudioTracks().forEach((track) => {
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
      // Receive-only connection so listeners still hear speakers after leaving mic
      pc.addTransceiver("audio", { direction: "recvonly" });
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

  /**
   * Offers are accepted even when this user has NOT joined voice, so listeners
   * can hear speakers (receive-only). Signals are handled strictly in order and
   * early ICE candidates are queued instead of dropped.
   */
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
    this.analysers.delete(peerId);
    const audio = this.audioEls.get(peerId);
    if (audio) {
      audio.srcObject = null;
      audio.remove();
      this.audioEls.delete(peerId);
    }
    const existing = this.peers.get(peerId);
    if (existing) {
      existing.onicecandidate = null;
      existing.ontrack = null;
      existing.onconnectionstatechange = null;
      existing.close();
      this.peers.delete(peerId);
    }
  }
}
