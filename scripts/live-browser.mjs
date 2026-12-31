import { goToPage, chooseTable } from "./workspace-navigation.mjs";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
export async function liveBrowser({
  base,
  owner,
  table,
  stopWorker,
  startWorker,
  current,
}) {
  const evidence = "docs/evidence/p1-05";
  mkdirSync(evidence, { recursive: true });
  const vite = spawn(
    process.execPath,
    [
      resolve("node_modules/vite/bin/vite.js"),
      "--host",
      "127.0.0.1",
      "--port",
      "5176",
      "--strictPort",
    ],
    {
      cwd: resolve("apps/web"),
      env: { ...process.env, ARCAVIN_API_TARGET: base },
      stdio: "ignore",
    },
  );
  let browser;
  try {
    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch("http://127.0.0.1:5176")).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    browser = await chromium.launch(
      process.env.ARCAVIN_CHROMIUM_PATH
        ? { executablePath: process.env.ARCAVIN_CHROMIUM_PATH }
        : {},
    );
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const a = await context.newPage(),
      b = await context.newPage(),
      runtimeErrors = [];
    for (const page of [a, b]) {
      page.on("pageerror", (e) => runtimeErrors.push(e.message));
      page.on("console", (e) => {
        if (e.type() !== "error") return;
        // A signed-out tab checks for an existing session before token sign-in.
        if (e.location().url === "http://127.0.0.1:5176/api/v1/auth/session" &&
            e.text().includes("401 (Unauthorized)")) return;
        runtimeErrors.push(e.text());
      });
      await page.goto("http://127.0.0.1:5176");
      await page.getByText("Use an API token", { exact: true }).click();
      await page.getByLabel("Access token").fill(owner);
      await page.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(
        page.getByText("Access confirmed by the server."),
      ).toBeVisible();
      await goToPage(page, "Tables");
      await chooseTable(page, table.id);
      await expect(
        page.getByText("Live updates connected", { exact: true }),
      ).toBeVisible({ timeout: 8000 });
    }
    const first = a.locator(".record-grid tbody tr").first();
    const value = Number(await first.locator("td").nth(0).innerText());
    await a.getByRole("button", { name: "Open record 1", exact: true }).click();
    await a.getByLabel("Cost").fill("777");
    stopWorker();
    await b
      .getByRole("button", { name: "Table settings", exact: true })
      .click();
    await b.locator(".formula-panel summary").click();
    await expect(b.getByLabel("Edit variable", { exact: true })).toBeVisible();
    const option = b.getByLabel("Edit variable", { exact: true });
    await option.selectOption({ label: "$table.{Rate}" });
    await b.getByLabel("Variable value", { exact: true }).fill("7");
    await b.getByRole("button", { name: "Save variable", exact: true }).click();
    await expect(b.getByText("Table structure saved.")).toBeVisible();
    await expect(first.locator("td").nth(1)).toHaveText(String(value * 7), {
      timeout: 10000,
    });
    await expect(a.getByLabel("Cost")).toHaveValue("777");
    await expect(a.getByText(/Background calculations pending/)).toBeVisible();
    await a.screenshot({ path: `${evidence}/pending.png`, fullPage: true });
    startWorker();
    await current();
    await expect(
      a.getByText("Background calculations current", { exact: true }),
    ).toBeVisible({ timeout: 10000 });
    const scans = [];
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await a.setViewportSize(viewport);
      const scan = await new AxeBuilder({ page: a })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(scan.violations).toEqual([]);
      expect(
        await a.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      scans.push({
        viewport: `${viewport.width}x${viewport.height}`,
        violations: scan.violations.length,
      });
      await a.screenshot({
        path: `${evidence}/${viewport.width === 1440 ? "desktop" : "mobile"}.png`,
        fullPage: true,
      });
    }
    expect(runtimeErrors).toEqual([]);
    writeFileSync(
      `${evidence}/live-check.json`,
      JSON.stringify(
        {
          workflow: [
            "two authenticated open clients",
            "variable change in second client",
            "automatic grid update in first client",
            "unsaved draft preserved",
            "worker stopped: current reads with pending status",
            "worker restart and durable completion",
          ],
          scans,
          runtimeErrors,
          storage: await a.evaluate(() => ({
            local: localStorage.length,
            session: sessionStorage.length,
          })),
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      "Real live-client browser checks passed: remote variable change, preserved draft, pending/current worker states, desktop/mobile accessibility.",
    );
  } finally {
    await browser?.close();
    vite.kill("SIGTERM");
  }
}
