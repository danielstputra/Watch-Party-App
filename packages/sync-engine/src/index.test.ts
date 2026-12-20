import { describe, it, expect } from "vitest";
import {
  ClockEstimator,
  VersionGate,
  computeClockSample,
  computeExpectedTime,
  evaluateDriftCorrection,
  formatTimecode,
} from "./index.js";

describe("@syncroom/sync-engine", () => {
  describe("ClockEstimator & computeClockSample", () => {
    it("calculates RTT and offset accurately", () => {
      // client sends at 1000, server receives at 1520 (offset +500, one-way 20), client receives at 1040
      const sample = computeClockSample(1000, 1520, 1040);
      expect(sample.rttMs).toBe(40);
      expect(sample.offsetMs).toBe(500);
    });

    it("selects the lowest-RTT sample from the rolling window", () => {
      const estimator = new ClockEstimator(5);
      estimator.recordSample(1000, 1600, 1200); // rtt 200, offset 500
      estimator.recordSample(2000, 2510, 2020); // rtt 20, offset 500 (best)
      estimator.recordSample(3000, 3700, 3400); // rtt 400, offset 500

      expect(estimator.getRttMs()).toBe(20);
      expect(estimator.getOffsetMs()).toBe(500);
      expect(estimator.getServerNow(4000)).toBe(4500);
    });
  });

  describe("computeExpectedTime", () => {
    it("returns anchor time unchanged when paused (isPlaying = false)", () => {
      const expected = computeExpectedTime(
        {
          isPlaying: false,
          anchorMediaTime: 120.5,
          anchorServerTs: 10000,
          playbackRate: 1.0,
        },
        25000
      );
      expect(expected).toBe(120.5);
    });

    it("advances expected time proportionally when playing", () => {
      const expected = computeExpectedTime(
        {
          isPlaying: true,
          anchorMediaTime: 100,
          anchorServerTs: 10000,
          playbackRate: 1.0,
        },
        15000
      );
      expect(expected).toBeCloseTo(105, 3);
    });

    it("respects custom playbackRate and clamps to durationSec", () => {
      const expected = computeExpectedTime(
        {
          isPlaying: true,
          anchorMediaTime: 100,
          anchorServerTs: 10000,
          playbackRate: 2.0,
        },
        20000,
        115
      );
      expect(expected).toBe(115);
    });
  });

  describe("evaluateDriftCorrection", () => {
    it("ignores drift under 150ms when playing", () => {
      const action = evaluateDriftCorrection({
        anchor: {
          isPlaying: true,
          anchorMediaTime: 100,
          anchorServerTs: 10000,
          playbackRate: 1.0,
        },
        localTimeSec: 100.1,
        serverNowMs: 10000,
      });
      expect(action.kind).toBe("ignore");
      expect(action.targetRate).toBe(1.0);
    });

    it("uses soft-sync speed-up (1.05x) when behind by 150ms-1500ms", () => {
      const action = evaluateDriftCorrection({
        anchor: {
          isPlaying: true,
          anchorMediaTime: 100,
          anchorServerTs: 10000,
          playbackRate: 1.0,
        },
        localTimeSec: 99.4, // 600ms behind
        serverNowMs: 10000,
      });
      expect(action.kind).toBe("soft-sync");
      expect(action.targetRate).toBe(1.05);
    });

    it("uses soft-sync slow-down (0.95x) when ahead by 150ms-1500ms", () => {
      const action = evaluateDriftCorrection({
        anchor: {
          isPlaying: true,
          anchorMediaTime: 100,
          anchorServerTs: 10000,
          playbackRate: 1.0,
        },
        localTimeSec: 100.6, // 600ms ahead
        serverNowMs: 10000,
      });
      expect(action.kind).toBe("soft-sync");
      expect(action.targetRate).toBe(0.95);
    });

    it("continues soft-sync hysteresis until drift drops below 50ms", () => {
      const action = evaluateDriftCorrection({
        anchor: {
          isPlaying: true,
          anchorMediaTime: 100,
          anchorServerTs: 10000,
          playbackRate: 1.0,
        },
        localTimeSec: 99.91, // 90ms behind
        serverNowMs: 10000,
        isCurrentlySoftSyncing: true,
      });
      expect(action.kind).toBe("soft-sync");
      expect(action.targetRate).toBe(1.05);
    });

    it("stops soft-sync when drift drops below 50ms", () => {
      const action = evaluateDriftCorrection({
        anchor: {
          isPlaying: true,
          anchorMediaTime: 100,
          anchorServerTs: 10000,
          playbackRate: 1.0,
        },
        localTimeSec: 99.97, // 30ms behind
        serverNowMs: 10000,
        isCurrentlySoftSyncing: true,
      });
      expect(action.kind).toBe("ignore");
      expect(action.targetRate).toBe(1.0);
    });

    it("uses hard-seek when drift exceeds 1500ms", () => {
      const action = evaluateDriftCorrection({
        anchor: {
          isPlaying: true,
          anchorMediaTime: 100,
          anchorServerTs: 10000,
          playbackRate: 1.0,
        },
        localTimeSec: 97.5, // 2500ms behind
        serverNowMs: 10000,
      });
      expect(action.kind).toBe("hard-seek");
      if (action.kind === "hard-seek") {
        expect(action.targetTimeSec).toBeCloseTo(100, 3);
      }
    });

    it("hard-seeks without rate-nudging when paused and out of position", () => {
      const action = evaluateDriftCorrection({
        anchor: {
          isPlaying: false,
          anchorMediaTime: 55.0,
          anchorServerTs: 10000,
          playbackRate: 1.0,
        },
        localTimeSec: 54.5, // 500ms off while paused
        serverNowMs: 20000,
      });
      expect(action.kind).toBe("hard-seek");
      expect(action.targetRate).toBe(1.0);
      if (action.kind === "hard-seek") {
        expect(action.targetTimeSec).toBe(55.0);
      }
    });
  });

  describe("VersionGate", () => {
    it("accepts strictly increasing versions and drops stale duplicates", () => {
      const gate = new VersionGate();
      expect(gate.accept(1)).toBe(true);
      expect(gate.accept(1)).toBe(false);
      expect(gate.accept(0)).toBe(false);
      expect(gate.accept(5)).toBe(true);
      expect(gate.accept(3)).toBe(false);
      expect(gate.getLastVersion()).toBe(5);
    });
  });

  describe("formatTimecode", () => {
    it("formats MM:SS and HH:MM:SS properly", () => {
      expect(formatTimecode(0)).toBe("00:00");
      expect(formatTimecode(65)).toBe("01:05");
      expect(formatTimecode(3661)).toBe("01:01:01");
      expect(formatTimecode(-10)).toBe("00:00");
    });
  });
});
