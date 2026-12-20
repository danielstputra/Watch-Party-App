import { test, expect, type Page } from "@playwright/test";

/**
 * Page Object Model for SyncRoom Landing & Room flows
 * Follows resilient accessibility locators (getByRole, getByLabel, getByPlaceholder)
 */
class SyncRoomPage {
  constructor(private readonly page: Page) {}

  async goto() {
    await this.page.goto("/");
  }

  async createRoom(options: { nickname: string; pin?: string; democracy?: boolean }) {
    await this.page.getByRole("tab", { name: "Buat Ruang" }).click();
    await this.page.getByLabel("Nama panggilan").fill(options.nickname);

    if (options.democracy) {
      await this.page.getByRole("button", { name: "Demokrasi" }).click();
    }

    if (options.pin) {
      await this.page.getByRole("switch", { name: /Lindungi ruang dengan PIN/i }).click();
      await this.page.getByPlaceholder("PIN 4-6 digit").fill(options.pin);
    }

    await this.page.getByRole("button", { name: "Buat Ruang", exact: true }).click();
    await expect(this.page).toHaveURL(/\/room\/[a-zA-Z0-9_-]+/);
  }
}

test.describe("SyncRoom E2E QA & Anti-Slop Audit", () => {
  test("Landing page validates inputs, toggles theme, and avoids horizontal overflow", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: /Nonton bareng lewat satu tautan/i })
    ).toBeVisible();

    // Check no horizontal overflow
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(overflow).toBe(false);

    // Check validation on empty nickname
    await page.getByRole("button", { name: "Buat Ruang", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText(/Masukkan nama panggilan/i);

    // Verify theme toggle works (dark -> light -> dark)
    const themeBtn = page.getByRole("button", { name: /Ganti ke mode/i });
    await themeBtn.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await themeBtn.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // Verify tab switching (Buat Ruang <-> Gabung Ruang)
    await page.getByRole("tab", { name: "Gabung Ruang" }).click();
    await expect(page.getByLabel("Kode atau tautan ruang")).toBeVisible();
    await page.getByRole("tab", { name: "Buat Ruang" }).click();
    await expect(page.getByRole("button", { name: "Buat Ruang", exact: true })).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test("Host creates room, opens QR modal, sends chat and emoji reaction", async ({ page }) => {
    const sr = new SyncRoomPage(page);
    await sr.goto();
    await sr.createRoom({ nickname: "Raka" });

    // Honest empty state when no media selected yet
    await expect(page.getByRole("heading", { name: "Belum ada video dipilih" })).toBeVisible();

    // Send a chat message
    await page.getByPlaceholder("Tulis pesan...").fill("Halo semua, siap nonton?");
    await page.getByRole("button", { name: "Kirim", exact: true }).click();
    await expect(page.getByText("Halo semua, siap nonton?")).toBeVisible();

    // Trigger emoji reaction
    await page.getByRole("button", { name: "Kirim reaksi 🔥" }).click();
    await expect(page.locator(".sr-reaction-float")).toBeVisible();

    // Open & close Share QR Modal with Escape
    await page.getByRole("button", { name: "QR Code" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByText("Bagikan Ruang Nonton")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    // Verify Peserta & Media tabs
    await page.getByRole("tab", { name: /Peserta/i }).click();
    await expect(page.getByText("Raka (Anda)")).toBeVisible();
    await expect(page.getByText("Host", { exact: true })).toBeVisible();

    await page.getByRole("tab", { name: "Media" }).click();
    await expect(page.getByLabel("Tautan YouTube")).toBeVisible();
    await expect(page.getByRole("heading", { name: "File Video Lokal" })).toBeVisible();
    await expect(page.getByText("Sinkronisasi Subtitle")).toBeVisible();

    // Check no horizontal overflow inside room view
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(overflow).toBe(false);
  });

  test("PIN-protected room rejects wrong PIN and syncs two participants in real time", async ({
    browser,
  }, testInfo) => {
    // Run full multi-user test once on desktop to keep suite fast and clean
    test.skip(testInfo.project.name !== "chromium-desktop", "Multi-user sync runs on desktop project");

    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const guestPage = await guestCtx.newPage();

    try {
      const host = new SyncRoomPage(hostPage);
      await host.goto();
      await host.createRoom({ nickname: "Sari", pin: "2468" });

      const roomUrl = hostPage.url();
      await expect(hostPage.getByRole("heading", { name: "Belum ada video dipilih" })).toBeVisible();

      // Guest opens shared link -> sees PIN gate
      await guestPage.goto(roomUrl);
      await expect(guestPage.getByRole("heading", { name: "Masuk ke Ruang Nonton" })).toBeVisible();
      await guestPage.getByLabel("Nama panggilan").fill("Budi");
      await guestPage.getByLabel("PIN ruang").fill("9999");
      await guestPage.getByRole("button", { name: "Gabung Ruang" }).click();
      await expect(guestPage.getByRole("alert")).toContainText(/PIN ruang tidak sesuai/i);

      // Guest enters correct PIN
      await guestPage.getByLabel("PIN ruang").fill("2468");
      await guestPage.getByRole("button", { name: "Gabung Ruang" }).click();
      await expect(guestPage.getByRole("heading", { name: "Belum ada video dipilih" })).toBeVisible();

      // Both see 2 participants
      await expect(hostPage.getByRole("tab", { name: /Peserta\s*2/i })).toBeVisible();
      await expect(guestPage.getByRole("tab", { name: /Peserta\s*2/i })).toBeVisible();

      // Real-time chat sync from Host -> Guest
      await hostPage.getByPlaceholder("Tulis pesan...").fill("Tes sinkron pesan!");
      await hostPage.getByRole("button", { name: "Kirim", exact: true }).click();
      await expect(guestPage.getByText("Tes sinkron pesan!")).toBeVisible();

      // Host refreshes page -> recovers Host badge via sessionStorage hostToken
      await hostPage.reload();
      await hostPage.getByRole("tab", { name: /Peserta/i }).click();
      await expect(hostPage.getByText("Host", { exact: true })).toBeVisible();
    } finally {
      await hostCtx.close();
      await guestCtx.close();
    }
  });
});
