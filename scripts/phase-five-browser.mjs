import { goToPage } from "./workspace-navigation.mjs";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";

// Serve the client on loopback and proxy only to the disposable API.
export async function checkStudio(base, token, revoke) {
  // Scoped token sign-in is available only on the disposable development server.
  const server = await createServer({
    root: "apps/web",
    server: {
      host: "127.0.0.1",
      port: 0,
      strictPort: true,
      proxy: { "/api": base, "/health": base },
    },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({
      executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
    });
    const page = await browser.newPage({
      hasTouch: true,
      viewport: { width: 1280, height: 820 },
    });
    page.setDefaultTimeout(10000);
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
    await page.getByText("Use an API token", { exact: true }).click();
    await page.getByLabel("Access token").fill(token);
    await button("Connect").click();
    await page.locator(".signed-in").waitFor();
    await goToPage(page, "Tables");
    const cells = page.locator(".studio-grid td[data-search-cell]");
    await expect(cells.first()).toHaveText("Plot 1");
    await cells.first().focus();
    await page.keyboard.press("Shift+ArrowDown");
    await expect(page.locator("[data-range]")).toHaveCount(2);
    await cells.first().evaluate((el) => {
      const data = new DataTransfer();
      data.setData("text/plain", "North\nSouth");
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await expect(page.locator(".range-preview")).toContainText("2 changes");
    await expect(cells.first()).toHaveText("Plot 1");
    await button("Apply changes").click();
    await expect(cells.first()).toHaveText("North");
    await expect(cells.nth(1)).toHaveText("South");
    await button("Change history").click();
    await button("Undo").click();
    await button("Confirm undo").click();
    await expect(cells.first()).toHaveText("Plot 1");
    await expect(cells.nth(1)).toHaveText("Plot 2");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 390, height: 844 });
    await button("Select cells").tap();
    await cells.first().tap();
    await cells.nth(2).tap();
    await expect(page.locator("[data-range]")).toHaveCount(3);
    await expect(page.locator(".editing")).toHaveCount(0);
    await button("Clear range").tap();
    await page.setViewportSize({ width: 1280, height: 820 });
    let requests = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/search")) requests++;
    });
    await button("Find").click();
    await page
      .getByRole("textbox", { name: "Find on this page" })
      .fill("Boundary 10001");
    await button("Search all pages").click();
    await page
      .getByRole("region", { name: "All pages" })
      .getByText("Boundary 10001")
      .click();
    await expect(cells.first()).toHaveText("Boundary 10001");
    await expect(cells.first()).toBeFocused();
    expect(requests).toBe(101);
    await cells.first().press("F2");
    await page.locator(".editing input").fill("Discard this draft");
    await revoke();
    await expect(cells).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator(".editing")).toHaveCount(0);
    console.log(
      "Studio passed paste preview, grouped undo, keyboard and touch ranges, last-page navigation and live revocation during editing.",
    );
  } finally {
    await browser?.close();
    await server.close();
  }
}
