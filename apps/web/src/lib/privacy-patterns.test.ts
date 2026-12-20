import { describe, it, expect } from "vitest";
import { classifySensitiveText, findSensitiveBoxes } from "./privacy-patterns.js";

describe("privacy-patterns", () => {
  it("detects Indonesian phone numbers, emails, NIK, and cards", () => {
    expect(classifySensitiveText("081234567890")).toBe("phone");
    expect(classifySensitiveText("+62812-3456-7890")).toBe("phone");
    expect(classifySensitiveText("budi@example.com")).toBe("email");
    expect(classifySensitiveText("3273010101990001")).toBe("nik");
    expect(classifySensitiveText("4111-1111-1111-1234")).toBe("card");
    expect(classifySensitiveText("Hello")).toBeNull();
  });

  it("redacts both the secret keyword and the adjacent value on the same line", () => {
    const boxes = findSensitiveBoxes(
      [
        { text: "Password:", bbox: { x0: 100, y0: 50, x1: 180, y1: 70 } },
        { text: "rahasia123", bbox: { x0: 190, y0: 50, x1: 280, y1: 70 } },
        { text: "Normal", bbox: { x0: 100, y0: 150, x1: 160, y1: 170 } },
      ],
      4
    );

    expect(boxes.length).toBe(2);
    expect(boxes[0]?.kind).toBe("secret-label");
    expect(boxes[1]?.x).toBe(186);
  });

  it("redacts password values separated by spaces and punctuation (e.g. 'Password : DanielsGanteng')", () => {
    const boxes = findSensitiveBoxes(
      [
        { text: "Password", bbox: { x0: 100, y0: 50, x1: 210, y1: 78 } },
        { text: ":", bbox: { x0: 218, y0: 52, x1: 226, y1: 78 } },
        { text: "DanielsGanteng", bbox: { x0: 236, y0: 50, x1: 420, y1: 78 } },
        { text: "OK", bbox: { x0: 200, y0: 200, x1: 240, y1: 230 } },
      ],
      6
    );

    expect(boxes.length).toBe(3);
    expect(boxes[2]?.x).toBe(230);
  });

  it("detects inline secret assignments without spaces and OTP values", () => {
    expect(classifySensitiveText("password:DanielsGanteng")).toBe("secret-label");
    expect(classifySensitiveText("pin=1234")).toBe("secret-label");

    const boxes = findSensitiveBoxes([
      { text: "OTP", bbox: { x0: 10, y0: 20, x1: 50, y1: 40 } },
      { text: "=", bbox: { x0: 56, y0: 20, x1: 66, y1: 40 } },
      { text: "482910", bbox: { x0: 74, y0: 20, x1: 140, y1: 40 } },
    ]);
    expect(boxes.length).toBe(3);
    expect(boxes[2]?.kind).toBe("otp");
  });
});
