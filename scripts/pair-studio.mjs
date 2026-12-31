import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createServer } from "vite";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";
import { tabTo } from "./sync-accessibility.mjs";

export async function pairStudio(ctx, { parent, child, read, url, edge }) {
  const server = await createServer({
    root: resolve("apps/web"),
    server: {
      host: "127.0.0.1",
      port: 0,
      proxy: { "/api": { target: ctx.base } },
    },
  });
  let browser;
  const errors = [];
  const { get, post, tick } = snapshotHarness({
    ...ctx,
    workerSettings: ["ARCAVIN_MIRROR_PAIRS=true"],
  });
  const listing = async () => (await get(ctx.path + "/sync/pairs")).pairs;
  const button = (p, name) => p.getByRole("button", { name, exact: true });
  const panel = (p) => p.getByRole("region", { name: "Mirror pairs" });
  async function login() {
    const p = await (await browser.newContext({ hasTouch: true })).newPage();
    p.setDefaultTimeout(9000);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(server.resolvedUrls.local[0]);
    await p.getByText("Use an API token", { exact: true }).click();
    await p.getByLabel("Access token").fill(ctx.owner);
    await button(p, "Connect").click();
    await expect(p.getByText("Access confirmed by the server.")).toBeVisible();
    await button(p, "Synchronization").click();
    await expect(panel(p)).toBeVisible();
    return p;
  }
  const checks = [];
  async function audit(page, stage) {
    const box = panel(page);
    assert(
      await box.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "Pair panel overflow",
    );
    const audit = await new AxeBuilder({ page })
      .include(".pair-panel")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    assert.deepEqual(
      audit.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      [],
    );
    checks.push({
      stage,
      axe: audit.testEngine,
      passed: audit.passes.map((r) => r.id),
      incomplete: audit.incomplete.map((r) => r.id),
      violations: [],
    });
  }
  try {
    await server.listen();
    browser = await chromium.launch({
      executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
    });
    const page = await login();
    const box = panel(page);
    const press = async (name) => {
      await tabTo(page, button(box, name));
      await page.keyboard.press("Enter");
    };
    await press("Pair mirrors");
    await expect(
      box.getByRole("heading", { name: "Review schedules" }),
    ).toBeFocused();
    const relation = box.getByLabel("Reviewed relationship");
    await tabTo(page, relation);
    await relation.selectOption(edge);
    await expect(box).toContainText("Full snapshot · Every 15 min");
    await expect(box).toContainText("Incremental · Every 30 min");
    await expect(button(box, "Confirm pairing")).toBeDisabled();
    await page.keyboard.press("Tab");
    await expect(box.getByLabel("Pair schedule")).toBeFocused();
    await page.keyboard.press("s");
    await expect(box.getByLabel("Pair schedule")).toHaveValue("shared");
    await box.getByLabel("Interval in minutes").fill("20");
    await page.setViewportSize({ width: 375, height: 812 });
    await audit(page, "preview");
    await box.screenshot({ path: ".local/p10-08/preview.png" });
    await press("Confirm pairing");
    await expect(
      box.getByRole("heading", { name: "Mirror pairs" }),
    ).toBeFocused();
    await expect(
      box.getByRole("status").filter({ hasText: "Mirrors paired" }),
    ).toBeVisible();
    await expect(box).toContainText("Every 20 min");
    const pair = (await listing())[0];
    assert.equal(pair.interval_minutes, 20);
    for (const id of [parent, child])
      assert.equal((await read(id)).enabled, false);
    console.log("Keyboard pairing and narrow preview passed.");
    const other = await login();
    await button(panel(other), "Edit pair schedule").click();
    await panel(other).getByLabel("Interval in minutes").fill("45");
    await button(box, "Edit pair schedule").click();
    await box.getByLabel("Pair schedule").selectOption("manual");
    await button(box, "Save pair schedule").click();
    await expect(box).toContainText("Shared schedule paused");
    await expect(box).toContainText("Manual only");
    await button(panel(other), "Save pair schedule").click();
    await expect(panel(other).getByRole("alert")).toContainText("changed");
    assert.equal((await listing())[0].next_run_at, null);
    console.log("Stale edit rejected.");
    await button(panel(other), "Open table series").click();
    await other
      .getByText("Sync settings and run history", { exact: true })
      .click();
    await expect(other.locator(".mirror-controls")).toContainText(
      "Paired mirror.",
    );
    await expect(other.locator(".mirror-controls form")).toHaveCount(0);
    await other.close();
    await button(box, "Refresh pair").tap();
    await expect(
      box.getByRole("status").filter({ hasText: "refresh queued" }),
    ).toBeFocused();
    const cancel = button(box, "Cancel pair refresh");
    page.once("dialog", (d) => d.dismiss());
    await cancel.tap();
    await expect(cancel).toBeFocused();
    await expect(cancel).toBeInViewport();
    const focusAfterDismissal = await page.evaluate(
      () => document.activeElement.textContent,
    );
    await audit(page, "dismissed");
    await expect(box).toContainText("refresh queued");
    page.once("dialog", (d) => d.accept());
    await cancel.tap();
    await expect(
      box.getByRole("status").filter({ hasText: "refresh cancelled" }),
    ).toBeFocused();
    const focusAfterCancellation = await page.evaluate(
      () => document.activeElement.textContent,
    );
    await button(box, "Retry pair").tap();
    await expect(
      box.getByRole("status").filter({ hasText: "refresh queued" }),
    ).toBeFocused();
    await expect(button(box, "Cancel pair refresh")).toBeVisible();
    const failed = (await get(url(parent) + "/sync/runs"))[0].pair_run_id;
    ctx.sql(
      `UPDATE metadata.sync_runs SET expires_at=now()-interval '1 second' WHERE pair_run_id='${failed}'`,
    );
    tick();
    await expect(box).toContainText("Run expired");
    await audit(page, "repair");
    await box.screenshot({ path: ".local/p10-08/repair.png" });
    await button(box, "Retry pair").click();
    await expect(button(box, "Cancel pair refresh")).toBeVisible();
    await waitFor(async () => {
      const run = (await get(url(parent) + "/sync/runs"))[0];
      if (run.state === "published") return true;
      assert.notEqual(run.state, "failed", run.error);
      tick();
      return false;
    }, "Pair recovery");
    await expect(
      box.getByRole("status").filter({ hasText: "refresh published" }),
    ).toBeFocused();
    await post(
      ctx.path + "/sync/pairs/refresh",
      { id: pair.id, expected_version: 2, retry_pair_run_id: failed },
      409,
    );
    for (const name of ["series", "volumes"]) {
      await button(box, "Inspect " + name).click();
      await expect(
        box.getByRole("heading", { name: "Run history · " + name }),
      ).toBeVisible();
      await expect(box.locator(".sync-log")).toContainText("Pair run");
    }
    const history = box.getByRole("list", { name: "Run history for volumes" });
    await tabTo(page, history);
    await expect(history).toBeFocused();
    await audit(page, "history");
    // The scrollport clips older entries. Expose them for a second contrast
    // scan without changing the foreground or background colors.
    const expanded = await page.addStyleTag({
      content: ".pair-panel .sync-log { max-height: none }",
    });
    try {
      await audit(page, "expanded history");
      assert(!checks.at(-1).incomplete.includes("color-contrast"));
    } finally {
      await expanded.evaluate((el) => el.remove());
    }
    await button(box, "Full refresh of both").click();
    await expect(button(box, "Cancel pair refresh")).toBeVisible();
    for (const id of [parent, child])
      assert.equal((await get(url(id) + "/sync/runs"))[0].incremental, false);
    page.once("dialog", (d) => d.accept());
    await button(box, "Cancel pair refresh").click();
    await expect(box).toContainText("refresh cancelled");
    await button(box, "Edit pair schedule").click();
    await box.getByLabel("Pair schedule").selectOption("shared");
    await button(box, "Save pair schedule").click();
    await expect(box).toContainText("Every 15 min");
    await expect(button(box, "Edit pair schedule")).toBeEnabled();
    ctx.sql(`UPDATE metadata.access_tokens SET revoked_at=now() WHERE schedule_table='${child}';
      UPDATE metadata.mirror_pairs SET next_run_at=now()-interval '1 minute' WHERE id='${pair.id}'`);
    tick();
    await button(page, "Refresh").click();
    await expect(box.getByRole("alert")).toContainText(
      "Shared schedule blocked",
    );
    await expect(box).toContainText("renew access");
    await button(box, "Unpair").click();
    await expect(box).toContainText("Both tables keep");
    await press("Confirm unpair");
    await expect(box).toContainText("Mirrors unpaired");
    await expect(button(box, "Pair mirrors")).toBeEnabled();
    assert.deepEqual(await listing(), []);
    for (const id of [parent, child])
      assert.equal((await read(id)).enabled, false);
    assert.deepEqual(errors, []);
    mkdirSync(".local/p10-10", { recursive: true });
    writeFileSync(
      ".local/p10-10/studio.json",
      JSON.stringify(
        {
          browser: browser.version(),
          viewport: page.viewportSize(),
          input: "Keyboard and simulated touch",
          focusAfterDismissal,
          focusAfterCancellation,
          checks,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      "Studio pair preview, focus, 375 px layout, live status, stale cadence, cancellation, repair, history and paused unpair passed.",
    );
  } finally {
    await browser?.close();
    await server.close();
  }
}
