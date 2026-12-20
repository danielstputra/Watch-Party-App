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
const SECRET_KEYWORD_RE =
  /^(?:password|passwd|pass|pwd|sandi|katasandi|otp|pin|token|secret|apikey|api_key|bearer|cvv|cvc)(?:[:=].*)?$/i;
const SEPARATOR_TOKEN_RE = /^[:=\-–—|>•]+$/;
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
 * "Password:", "Password :", or "OTP =" is detected, separator tokens and
 * following value tokens on the same horizontal line are also redacted.
 */
export function findSensitiveBoxes(
  words: OcrWord[],
  paddingPx = 6
): RedactionBox[] {
  const boxes: RedactionBox[] = [];
  const addedIndices = new Set<number>();

  const pushBox = (index: number, word: OcrWord, kind: SensitiveKind) => {
    if (addedIndices.has(index)) return;
    addedIndices.add(index);
    boxes.push({
      x: Math.max(0, word.bbox.x0 - paddingPx),
      y: Math.max(0, word.bbox.y0 - paddingPx),
      width: Math.max(12, word.bbox.x1 - word.bbox.x0 + paddingPx * 2),
      height: Math.max(12, word.bbox.y1 - word.bbox.y0 + paddingPx * 2),
      kind,
    });
  };

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (!word) continue;

    const kind = classifySensitiveText(word.text);
    if (!kind) continue;

    pushBox(i, word, kind);

    // Redact separator + value tokens right after a secret keyword
    // Handles "Password : DanielsGanteng", "Password: rahasia123", "OTP = 482910"
    if (kind === "secret-label") {
      const labelCenterY = (word.bbox.y0 + word.bbox.y1) / 2;
      const lineHeight = Math.max(16, word.bbox.y1 - word.bbox.y0);
      let prevRight = word.bbox.x1;
      let redactedValues = 0;

      for (let j = i + 1; j < words.length && redactedValues < 4; j += 1) {
        const next = words[j];
        if (!next) break;
        const nextCenterY = (next.bbox.y0 + next.bbox.y1) / 2;
        const sameLine = Math.abs(nextCenterY - labelCenterY) <= Math.max(24, lineHeight * 0.85);
        const horizontalGap = next.bbox.x0 - prevRight;
        if (!sameLine || horizontalGap > lineHeight * 6) break;

        const trimmed = next.text.trim();
        if (!trimmed) continue;

        prevRight = Math.max(prevRight, next.bbox.x1);
        if (SEPARATOR_TOKEN_RE.test(trimmed)) {
          pushBox(j, next, "secret-label");
          continue;
        }

        pushBox(j, next, OTP_CODE_RE.test(trimmed) ? "otp" : "secret-label");
        redactedValues += 1;
      }
    }
  }

  return boxes;
}
