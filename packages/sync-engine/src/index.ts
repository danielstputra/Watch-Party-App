/**
 * @syncroom/sync-engine
 * Pure TypeScript synchronization engine (zero DOM / React dependencies).
 * Implements NTP-lite clock offset estimation, expected playback time calculation,
 * monotonic version gating, and 3-tier drift correction.
 */

export const DRIFT_IGNORE_THRESHOLD_MS = 150;
export const DRIFT_SOFT_SYNC_STOP_MS = 50;
export const DRIFT_HARD_SEEK_THRESHOLD_MS = 1500;
export const SOFT_SYNC_FAST_RATE = 1.05;
export const SOFT_SYNC_SLOW_RATE = 0.95;

export interface ClockSample {
  clientSentTs: number;
  serverTs: number;
  clientRecvTs: number;
  rttMs: number;
  offsetMs: number;
}

export interface PlaybackAnchor {
  isPlaying: boolean;
  anchorMediaTime: number;
  anchorServerTs: number;
  playbackRate: number;
}

export type DriftAction =
  | {
      kind: "ignore";
      driftMs: number;
      expectedTimeSec: number;
      targetRate: number;
    }
  | {
      kind: "soft-sync";
      driftMs: number;
      expectedTimeSec: number;
      targetRate: number;
    }
  | {
      kind: "hard-seek";
      driftMs: number;
      expectedTimeSec: number;
      targetTimeSec: number;
      targetRate: number;
    };

/**
 * Computes a single NTP-lite clock sample from a PING/PONG round trip.
 * RTT = t1 - t0
 * ClockOffset = t_s - (t0 + RTT / 2)
 */
export function computeClockSample(
  clientSentTs: number,
  serverTs: number,
  clientRecvTs: number
): ClockSample {
  const rttMs = Math.max(0, clientRecvTs - clientSentTs);
  const offsetMs = serverTs - (clientSentTs + rttMs / 2);
  return {
    clientSentTs,
    serverTs,
    clientRecvTs,
    rttMs,
    offsetMs,
  };
}

/**
 * Tracks recent PING/PONG samples and selects the lowest-RTT sample
 * (with rolling window) to produce a stable clock offset estimate.
 */
export class ClockEstimator {
  private readonly samples: ClockSample[] = [];
  private readonly maxSamples: number;
  private currentOffsetMs = 0;
  private currentRttMs = 0;

  constructor(maxSamples = 5) {
    this.maxSamples = Math.max(1, maxSamples);
  }

  recordSample(
    clientSentTs: number,
    serverTs: number,
    clientRecvTs: number
  ): ClockSample {
    const sample = computeClockSample(clientSentTs, serverTs, clientRecvTs);
    this.samples.push(sample);
    if (this.samples.length > this.maxSamples) {
      this.samples.shift();
    }
    this.recompute();
    return sample;
  }

  private recompute(): void {
    if (this.samples.length === 0) return;
    // Choose the sample with the lowest RTT to minimize asymmetric latency jitter
    let best = this.samples[0]!;
    for (let i = 1; i < this.samples.length; i += 1) {
      const candidate = this.samples[i]!;
      if (candidate.rttMs < best.rttMs) {
        best = candidate;
      }
    }
    this.currentOffsetMs = best.offsetMs;
    this.currentRttMs = best.rttMs;
  }

  getOffsetMs(): number {
    return this.currentOffsetMs;
  }

  getRttMs(): number {
    return this.currentRttMs;
  }

  getSampleCount(): number {
    return this.samples.length;
  }

  getServerNow(localNowMs: number): number {
    return localNowMs + this.currentOffsetMs;
  }

  reset(): void {
    this.samples.length = 0;
    this.currentOffsetMs = 0;
    this.currentRttMs = 0;
  }
}

/**
 * Calculates the expected playback position in seconds at a given server timestamp.
 * If paused, returns the anchor time directly without advancing.
 */
export function computeExpectedTime(
  anchor: PlaybackAnchor,
  serverNowMs: number,
  durationSec?: number
): number {
  let expected = anchor.anchorMediaTime;

  if (anchor.isPlaying) {
    const elapsedSec = Math.max(0, (serverNowMs - anchor.anchorServerTs) / 1000);
    expected = anchor.anchorMediaTime + elapsedSec * anchor.playbackRate;
  }

  if (expected < 0 || !Number.isFinite(expected)) {
    expected = 0;
  }

  if (durationSec !== undefined && durationSec > 0 && expected > durationSec) {
    expected = durationSec;
  }

  return expected;
}

/**
 * Evaluates the 3-tier drift correction policy:
 * - |drift| < 150ms (or < 50ms when already soft-syncing): ignore / restore nominal rate
 * - 150ms <= |drift| <= 1500ms: soft sync (nudge rate to 1.05x or 0.95x of base rate)
 * - |drift| > 1500ms: hard seek directly to expectedTimeSec
 */
export function evaluateDriftCorrection(params: {
  anchor: PlaybackAnchor;
  localTimeSec: number;
  serverNowMs: number;
  durationSec?: number;
  isCurrentlySoftSyncing?: boolean;
}): DriftAction {
  const {
    anchor,
    localTimeSec,
    serverNowMs,
    durationSec,
    isCurrentlySoftSyncing = false,
  } = params;

  const expectedTimeSec = computeExpectedTime(anchor, serverNowMs, durationSec);
  const driftMs = (expectedTimeSec - localTimeSec) * 1000;
  const absDriftMs = Math.abs(driftMs);
  const baseRate = anchor.playbackRate > 0 ? anchor.playbackRate : 1.0;

  // When paused, never rate-nudge; only hard-seek if visibly out of position
  if (!anchor.isPlaying) {
    if (absDriftMs > DRIFT_IGNORE_THRESHOLD_MS) {
      return {
        kind: "hard-seek",
        driftMs,
        expectedTimeSec,
        targetTimeSec: expectedTimeSec,
        targetRate: baseRate,
      };
    }
    return {
      kind: "ignore",
      driftMs,
      expectedTimeSec,
      targetRate: baseRate,
    };
  }

  if (absDriftMs > DRIFT_HARD_SEEK_THRESHOLD_MS) {
    return {
      kind: "hard-seek",
      driftMs,
      expectedTimeSec,
      targetTimeSec: expectedTimeSec,
      targetRate: baseRate,
    };
  }

  // Hysteresis: if already soft-syncing, keep nudging until within 50ms
  const enterSoftSyncThreshold = isCurrentlySoftSyncing
    ? DRIFT_SOFT_SYNC_STOP_MS
    : DRIFT_IGNORE_THRESHOLD_MS;

  if (absDriftMs >= enterSoftSyncThreshold) {
    const nudgeMultiplier = driftMs > 0 ? SOFT_SYNC_FAST_RATE : SOFT_SYNC_SLOW_RATE;
    return {
      kind: "soft-sync",
      driftMs,
      expectedTimeSec,
      targetRate: Number((baseRate * nudgeMultiplier).toFixed(3)),
    };
  }

  return {
    kind: "ignore",
    driftMs,
    expectedTimeSec,
    targetRate: baseRate,
  };
}

/**
 * Monotonic version guard to drop stale state packets arriving out of order.
 */
export class VersionGate {
  private lastVersion = -1;

  accept(version: number): boolean {
    if (!Number.isInteger(version) || version < 0) {
      return false;
    }
    if (version <= this.lastVersion) {
      return false;
    }
    this.lastVersion = version;
    return true;
  }

  getLastVersion(): number {
    return this.lastVersion;
  }

  reset(): void {
    this.lastVersion = -1;
  }
}

/**
 * Formats seconds into HH:MM:SS or MM:SS for stable timecode display.
 */
export function formatTimecode(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");

  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}
