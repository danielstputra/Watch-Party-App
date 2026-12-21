import { describe, it, expect } from "vitest";
import {
  VisualSafetyTracker,
  analyzeMediaSafety,
  analyzeTextSafety,
  analyzeVisualFrameSafety,
  maskMatchedTerm,
} from "./content-safety.js";

function makeSolidImageData(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  noiseAmplitude = 0
): { data: Uint8ClampedArray; width: number; height: number } {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const wave = noiseAmplitude > 0 ? Math.round(Math.sin(i * 0.37) * noiseAmplitude) : 0;
    const idx = i * 4;
    data[idx] = Math.max(0, Math.min(255, r + wave));
    data[idx + 1] = Math.max(0, Math.min(255, g + Math.round(wave * 0.7)));
    data[idx + 2] = Math.max(0, Math.min(255, b + Math.round(wave * 0.5)));
    data[idx + 3] = 255;
  }
  return { data, width, height };
}

describe("content-safety", () => {
  it("masks matched terms cleanly without echoing raw words verbatim", () => {
    expect(maskMatchedTerm("pornhub")).toBe("po****b");
    expect(maskMatchedTerm("slot gacor")).toBe("sl** ga***");
  });

  it("blocks adult/pornography, gambling, and illegal URLs while allowing safe videos", () => {
    const porn = analyzeMediaSafety({ url: "https://www.pornhub.com/view_video.php?viewkey=123" });
    expect(porn?.category).toBe("porn");
    expect(porn?.allowOverride).toBe(true);

    const judol = analyzeMediaSafety({ url: "https://slotgacor.xyz/login" });
    expect(judol?.category).toBe("gambling");

    const judolKeyword = analyzeMediaSafety({
      url: "https://example.com/promo-slot-gacor-maxwin",
    });
    expect(judolKeyword?.category).toBe("gambling");

    const onion = analyzeMediaSafety({ url: "http://abc123.onion/market" });
    expect(onion?.category).toBe("scam-illegal");

    const safe = analyzeMediaSafety({
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      title: "Classic Music Video - Official Upload",
    });
    expect(safe).toBeNull();
  });

  it("avoids false positives on innocent words containing substrings", () => {
    expect(analyzeTextSafety("Classic assessment class password therapist cocktail", "ocr")).toBeNull();
    expect(analyzeTextSafety("Tutorial memasak nasi goreng enak di rumah", "ocr")).toBeNull();
    expect(analyzeTextSafety("Pertandingan sepak bola malam ini sangat seru", "ocr")).toBeNull();
  });

  it("detects CSAM with zero-tolerance (allowOverride = false)", () => {
    const alert = analyzeTextSafety("link bokep anak viral", "ocr");
    expect(alert?.category).toBe("csam");
    expect(alert?.severity).toBe("critical");
    expect(alert?.allowOverride).toBe(false);
  });

  it("detects OCR text for gambling, drugs, violence, and phishing", () => {
    expect(analyzeTextSafety("DAFTAR SLOT GACOR MAXWIN HARI INI", "ocr")?.category).toBe(
      "gambling"
    );
    expect(analyzeTextSafety("jual sabu siap kirim", "ocr")?.category).toBe("illegal-drugs");
    expect(analyzeTextSafety("cara membuat bom sederhana", "ocr")?.category).toBe("violence");
    expect(analyzeTextSafety("jasa hack akun dan carding murah", "ocr")?.category).toBe(
      "scam-illegal"
    );
  });

  it("rejects flat solid-color walls/slides and dark frames in visual analyzer", () => {
    const flatBeige = makeSolidImageData(64, 36, 210, 165, 130, 0);
    expect(analyzeVisualFrameSafety(flatBeige).triggered).toBe(false);

    const darkFrame = makeSolidImageData(64, 36, 20, 22, 28, 10);
    expect(analyzeVisualFrameSafety(darkFrame).triggered).toBe(false);
  });

  it("requires consecutive positive frames before triggering visual block", () => {
    const texturedSkin = makeSolidImageData(64, 36, 205, 150, 120, 28);
    const metrics = analyzeVisualFrameSafety(texturedSkin);
    expect(metrics.triggered).toBe(true);

    const tracker = new VisualSafetyTracker(3);
    expect(tracker.push(metrics)).toBeNull();
    expect(tracker.push(metrics)).toBeNull();
    const alert = tracker.push(metrics);
    expect(alert?.category).toBe("porn");
    expect(alert?.source).toBe("visual");

    // Reset clears tracker
    tracker.reset();
    expect(tracker.getHits()).toBe(0);
  });
});
