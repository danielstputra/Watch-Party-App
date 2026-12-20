export type SensitiveKind =
  | "phone"
  | "email"
  | "card"
  | "nik"
  | "secret-label"
  | "otp";

export interface OcrWord {
  text: string;
  bbox: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  };
}

export interface RedactionBox {
  x: number;
  y: number;
  width: number;
  height: number;
  kind: SensitiveKind;
}

const PHONE_RE = /(?:\+62|62|0)8[1-9][0-9\s-]{7,13}/;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const CARD_RE = /(?:\d[ -]*?){13,19}/;
const NIK_RE = /\b\d{16}\b/;
const SECRET_KEYWORD_RE = /^(?:password|passwd|sandi|katasandi|otp|pin|token|secret|apikey|api_key|bearer|cvv|cvc):?$/i;
const OTP_CODE_RE = /^\d{4,8}$/;

export function classifySensitiveText(raw: string): SensitiveKind | null {
  const text = raw.trim();
  if (!text) return null;

  if (EMAIL_RE.test(text)) return "email";
  if (SECRET_KEYWORD_RE.test(text)) return "secret-label";
  if (NIK_RE.test(text)) return "nik";

  const digitsOnly = text.replace(/\D/g, "");
  if (PHONE_RE.test(text) && digitsOnly.length >= 10 && digitsOnly.length <= 15) {
    return "phone";
  }
  if (digitsOnly.length >= 13 && digitsOnly.length <= 19 && CARD_RE.test(text)) {
    return "card";
  }
  return null;
}

/**
 * Finds bounding boxes for sensitive OCR words. When a secret label such as
 * "password:" or "OTP:" is detected, the immediately following token on the
 * same horizontal line is also redacted.
 */
export function findSensitiveBoxes(
  words: OcrWord[],
  paddingPx = 6
): RedactionBox[] {
  const boxes: RedactionBox[] = [];

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (!word) continue;

    const kind = classifySensitiveText(word.text);
    if (!kind) continue;

    boxes.push({
      x: Math.max(0, word.bbox.x0 - paddingPx),
      y: Math.max(0, word.bbox.y0 - paddingPx),
      width: Math.max(12, word.bbox.x1 - word.bbox.x0 + paddingPx * 2),
      height: Math.max(12, word.bbox.y1 - word.bbox.y0 + paddingPx * 2),
      kind,
    });

    // Redact the value word right after a secret keyword (e.g., "password: ********", "OTP 123456")
    if (kind === "secret-label") {
      const next = words[i + 1];
      if (next) {
        const sameLine = Math.abs(next.bbox.y0 - word.bbox.y0) < 28;
        const looksLikeValue =
          OTP_CODE_RE.test(next.text.trim()) || next.text.trim().length >= 3;
        if (sameLine && looksLikeValue) {
          boxes.push({
            x: Math.max(0, next.bbox.x0 - paddingPx),
            y: Math.max(0, next.bbox.y0 - paddingPx),
            width: Math.max(12, next.bbox.x1 - next.bbox.x0 + paddingPx * 2),
            height: Math.max(12, next.bbox.y1 - next.bbox.y0 + paddingPx * 2),
            kind: OTP_CODE_RE.test(next.text.trim()) ? "otp" : "secret-label",
          });
        }
      }
    }
  }

  return boxes;
}
