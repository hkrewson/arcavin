import { goToPage, chooseTable } from "./workspace-navigation.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

import { tabTo, auditSync } from "./sync-accessibility.mjs";

export async function progressChecks(context) {
  const accessibility = process.argv.includes("--accessibility");
  const {
    base,
    sourceId,
    sourceSql,
    agentId,
    sql,
    transport,
    request,
    view,
    owner,
    path,
    runAgent,
    stopAgent,
  } = context;
  const { post, get, tick, start, staged, publish } = snapshotHarness(context);
  sourceSql(`CREATE TABLE large_items(id bigint PRIMARY KEY,amount integer NOT NULL,label text);
 INSERT INTO large_items SELECT i,i,repeat('x',100) FROM generate_series(1,10002) i;
 GRANT SELECT ON large_items TO arcavin_source_reader`);
  const table = await post(path + "/mirrors", {
    name: "Stock totals",
    source_id: sourceId,
    source_table: { schema: "public", table: "large_items" },
    interval_minutes: 15,
    incremental: false,
  });
  const url = path + "/tables/" + table.id;
  const launch = async () => {
    runAgent();
    await waitFor(
      () =>
        sql(
          `SELECT incremental_transfer FROM metadata.agents WHERE id='${agentId}'`,
        ) === "t",
      "Missing capabilities",
    );
  };
  await launch();
  const schedule = process.argv.includes("--schedule-studio");
  let first;
  if (!schedule) {
    first = await start(url);
    tick();
    await staged(url, first, 10002);
    await publish(url, first);
    stopAgent();
  }
  const poll = () =>
    transport("poll", { protocol_version: 2 }, "agent", 200, {
      headers: {
        "content-type": "application/json",
        "arcavin-snapshot-transfer": "1",
        "arcavin-postgres-snapshots": "1",
        "arcavin-incremental-transfer": "1",
      },
    });
  const vite = spawn(
    process.execPath,
    [
      resolve("node_modules/vite/bin/vite.js"),
      "--host",
      "127.0.0.1",
      "--port",
      "5178",
      "--strictPort",
    ],
    {
      cwd: resolve("apps/web"),
      env: { ...process.env, ARCAVIN_API_TARGET: base },
      stdio: "inherit",
    },
  );
  let browser;
  try {
    const origin = "http://127.0.0.1:5178";
    await waitFor(
      () =>
        fetch(origin).then(
          (r) => r.ok,
          () => false,
        ),
      "Studio unavailable",
    );
    browser = await chromium.launch(
      process.env.ARCAVIN_CHROMIUM_PATH
        ? { executablePath: process.env.ARCAVIN_CHROMIUM_PATH }
        : {},
    );
    const errors = [];
    const button = (p, name) => p.getByRole("button", { name, exact: true });
    async function login(touch = false, credential = owner) {
      const p = await (
        await browser.newContext({ hasTouch: touch, isMobile: touch })
      ).newPage();
      p.setDefaultTimeout(10000);
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(origin);
      await p.getByText("Use an API token", { exact: true }).click();
      await p.getByLabel("Access token").fill(credential);
      await button(p, "Connect").click();
      await expect(
        p.getByText("Access confirmed by the server."),
      ).toBeVisible();
      await goToPage(p, "Tables");
      await chooseTable(p, table.id);
      if (credential !== owner) return p;
      const summary = p.getByText("Sync settings and run history", {
        exact: true,
      });
      if (accessibility && !touch) {
        await tabTo(p, summary);
        await p.keyboard.press("Enter");
      } else await summary.click();
      return p;
    }
    // Finish the cold Vite load before opening the second isolated context.
    // Both pages remain open for the concurrent edit and conflict checks.
    const page = await login();
    const other = await login(accessibility);
    if (schedule) {
      const { scheduleStudio } = await import("./schedule-studio.mjs");
      await scheduleStudio(context, { page, other, login, button, url });
      assert.deepEqual(errors, []);
      return;
    }
    const progress = (p) => p.getByRole("region", { name: "Sync progress" });
    async function click(p, name, suffix = "/sync") {
      const target = button(p, name);
      await expect(target).toBeEnabled();
      if (accessibility && p === page)
        await tabTo(p, target, name === "Start large incremental sync");
      const [res] = await Promise.all([
        p.waitForResponse(
          (r) => r.url().endsWith(suffix) && r.request().method() === "POST",
        ),
        !accessibility
          ? target.click()
          : p === page
            ? p.keyboard.press("Enter")
            : target.tap(),
      ]);
      assert.equal(res.status(), 200, name);
      if (accessibility && p === page)
        await expect(
          name === "Retry sync"
            ? p.getByRole("heading", { name: "Synchronization", exact: true })
            : progress(p),
        ).toBeFocused();
      return res.json();
    }
    await poll();
    const run = await click(page, "Start large full snapshot");
    tick();
    const { open } = (await poll()).snapshot;
    const send = (message, status = 200) =>
      transport("transfer", { ...open, message }, "agent", status);
    await send({
      kind: "begin",
      plan: open.message.plan,
      source_snapshot: "fixture",
      captured_at: new Date().toISOString(),
    });
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      id: String(i + 1),
      amount: String(i + 1),
      label: "sample",
    }));
    const batch = { kind: "batch", sequence: 0, rows, unchanged: [] };
    await send(batch);
    await send(batch);
    await expect(progress(other)).toContainText("1,000 rows received", {
      timeout: 10000,
    });
    await expect(progress(other)).toContainText(
      "Large transfer · Full snapshot",
    );
    await expect(progress(other)).toContainText("Attempt 1 of 3");
    await expect(progress(other)).toContainText(/\d+s elapsed/);
    if (accessibility) {
      const speech = progress(other)
        .getByRole("status")
        .filter({ hasText: "attempt 1" });
      await expect(speech).toHaveText(
        "Manual sync, large transfer, full snapshot, extracting, attempt 1",
      );
      const clock = progress(other).getByText(/s elapsed/);
      const before = await clock.textContent();
      await expect(clock).not.toHaveText(before, { timeout: 8000 });
      await expect(speech).toHaveText(
        "Manual sync, large transfer, full snapshot, extracting, attempt 1",
      );
    }
    const health = async () =>
      (await get(path + "/sync/health")).find((h) => h.table_id === table.id);
    const h = await health();
    assert.equal(h.progress.rows_received, 1000);
    assert.equal(h.mirror.published_run_id, first);
    // Expire only the disposable lease. A new attempt must start at zero.
    sql(
      `UPDATE metadata.sync_attempts SET last_progress_at=now()-interval '31 seconds' WHERE run_id='${run.id}'`,
    );
    tick();
    await send(batch, 409);
    const replacement = (await poll()).snapshot.open;
    const resume = (message) =>
      transport("transfer", { ...replacement, message }, "agent", 200);
    await expect(progress(other)).toContainText("Attempt 2 of 3", {
      timeout: 10000,
    });
    await expect(progress(other)).toContainText("0 rows received");
    await resume({
      kind: "begin",
      plan: replacement.message.plan,
      source_snapshot: "replacement",
      captured_at: new Date().toISOString(),
    });
    await resume(batch);
    await expect(progress(other)).toContainText("1,000 rows received", {
      timeout: 10000,
    });
    await request(url + "/sync/cancel", view.token, 403, "POST", {
      run_id: run.id,
      request_id: randomUUID(),
    });
    sql(
      `UPDATE metadata.mirrors SET next_run_at=now()-interval '1 minute' WHERE table_id='${table.id}'`,
    );
    tick();
    tick();
    const runs = () => get(url + "/sync/runs");
    assert.equal((await runs()).length, 2);
    await other.setViewportSize({ width: 390, height: 844 });
    await expect(progress(other)).toBeVisible();
    assert(
      await other.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    if (accessibility) {
      await expect(
        progress(page).getByRole("status").filter({ hasText: "attempt 2" }),
      ).toBeAttached();
      await auditSync(other, ".mirror-controls", "touch");
      await auditSync(page, ".mirror-controls", "keyboard");
      const cancelButton = button(page, "Cancel sync");
      await tabTo(page, cancelButton);
      await page.keyboard.press("Space");
      await expect(button(page, "Keep syncing")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(cancelButton).toBeFocused();
      const filter = page.getByRole("combobox", { name: "Filter sync runs" });
      await tabTo(page, filter);
      await page.keyboard.press("f");
      await expect(filter).toHaveValue("failed");
      await expect(page.getByText("No matching runs.")).toBeVisible();
    } else {
      const audit = await new AxeBuilder({ page: other })
        .include(".mirror-controls")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        audit.violations.map((v) => v.id),
        [],
      );
      await progress(other).screenshot({
        path: "docs/evidence/p8-08/progress-mobile.png",
      });
    }
    const activate = (target) =>
      accessibility ? target.tap() : target.click();
    const cancelControl = button(other, "Cancel sync");
    await activate(cancelControl);
    const keep = button(other, "Keep syncing");
    await expect(keep).toBeFocused();
    await expect(keep).toHaveAttribute("aria-expanded", "true");
    await expect(keep).toHaveAccessibleDescription(
      /last publication and schedule/,
    );
    await expect(button(other, "Confirm cancellation")).toBeVisible();
    if (accessibility) {
      const audit = await new AxeBuilder({ page: other })
        .include(".sync-confirm")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        audit.violations.map((v) => v.id),
        [],
      );
    }
    await activate(keep);
    await expect(cancelControl).toBeFocused();
    await expect(cancelControl).toHaveAttribute("aria-expanded", "false");
    await expect(button(other, "Confirm cancellation")).toHaveCount(0);
    await activate(cancelControl);
    const cancelled = await click(
      other,
      "Confirm cancellation",
      "/sync/cancel",
    );
    assert.equal(cancelled.progress.rows_received, 1000);
    assert.equal(cancelled.state, "cancelled");
    assert.equal(cancelled.progress.attempt, 2);
    await transport(
      "transfer",
      { ...replacement, message: batch },
      "agent",
      409,
    );
    await send(batch, 409);
    assert.equal(
      sql(
        `SELECT count(*) FROM metadata.sync_staging WHERE run_id='${run.id}'`,
      ),
      "0",
    );
    tick();
    tick();
    const scheduled = (await runs())[0];
    assert(scheduled.scheduled);
    assert.equal(scheduled.state, "extracting");
    await post(url + "/sync/cancel", { run_id: run.id }, 409);
    await post(url + "/sync", {}, 409);
    assert.equal((await runs()).length, 3);
    const body = { run_id: scheduled.id, request_id: randomUUID() };
    const cancel = () =>
      request(url + "/sync/cancel", owner, 200, "POST", body);
    assert.deepEqual(await cancel(), await cancel());
    assert.equal((await health()).mirror.interval_minutes, 15);
    assert.equal((await health()).mirror.published_run_id, first);
    await poll();
    const failure = await click(page, "Start large incremental sync");
    tick();
    const assignment = (await poll()).snapshot;
    await transport(
      "transfer",
      { ...assignment.open, message: { kind: "abort", code: "query_timeout" } },
      "agent",
      200,
    );
    await expect(progress(page)).toContainText("Source query timed out", {
      timeout: 10000,
    });
    if (accessibility)
      await expect(
        progress(page)
          .getByRole("status")
          .filter({ hasText: "Source query timed out" }),
      ).toContainText("incremental, failed");
    await button(page, "Synchronization").click();
    const card = page.getByRole("article", { name: "Stock totals" });
    await expect(card).toContainText("Large transfer · Incremental");
    await expect(card).toContainText("Source query timed out");
    if (accessibility) await auditSync(page, ".sync-overview", "recovery");
    else await card.screenshot({ path: "docs/evidence/p8-08/recovery.png" });
    const retry = await click(page, "Retry sync");
    assert(retry.incremental && retry.progress.large_transfer);
    await post(
      url + "/sync",
      {
        retry: {
          run_id: failure.id,
          expected_version: table.mirror.version,
          full_snapshot: false,
        },
      },
      409,
    );
    tick();
    await launch();
    await staged(url, retry.id, 10002);
    await expect(progress(other)).toContainText("10,002 rows received", {
      timeout: 10000,
    });
    await publish(url, retry.id);
    await expect(progress(other)).toContainText("Manual · published", {
      timeout: 10000,
    });
    assert.equal((await health()).mirror.published_run_id, retry.id);
    assert.deepEqual(errors, []);
    console.log(
      "Two Studio sessions verified partial progress, cancellation, schedule exclusion, stale commands, retry and publication.",
    );
  } finally {
    await browser?.close();
    vite.kill("SIGTERM");
  }
}
