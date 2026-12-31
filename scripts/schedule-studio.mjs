import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { snapshotHarness } from "./snapshot-harness.mjs";

export async function scheduleStudio(
  context,
  { page, other, login, button, url },
) {
  const { owner, viewer, view, request } = context;
  const { get, start, tick, staged, publish } = snapshotHarness(context);
  const saved = async () => (await get(url)).mirror;
  await request(url + "/grants/" + viewer.id, owner, 204, "PUT", {
    actions: ["table_read"],
  });
  const reader = await login(false, view.token);
  await expect(reader.locator(".data-path")).toHaveAttribute(
    "data-table-id",
    url.split("/").at(-1),
  );
  await expect(reader.getByText("Sync settings and run history")).toHaveCount(
    0,
  );
  await request(url + "/sync/schedule", view.token, 403);
  await request(url + "/sync", view.token, 403, "PATCH", {
    request_id: randomUUID(),
    expected_version: (await saved()).version,
    enabled: false,
    interval_minutes: 15,
    schedule_transfer: "large",
  });
  const size = (p) => p.getByLabel("Scheduled transfer size");
  const method = page.getByLabel("Sync method");
  const save = (p) => button(p, "Save sync settings");
  const reload = (p) => button(p, "Reload sync settings");
  const preview = page.locator(".schedule-preview");
  const enabled = page.getByLabel("Synchronization enabled");
  await button(other, "Daily").click();
  await page.setViewportSize({ width: 375, height: 812 });
  await size(page).focus();
  await page.keyboard.press("l");
  await expect(size(page)).toHaveValue("large");
  await method.selectOption("incremental");
  await expect(preview).toContainText("Publish a large full snapshot");
  await expect(save(page)).toBeDisabled();
  await method.selectOption("full");
  await button(page, "Hourly").click();
  await expect(preview).toContainText("Estimated next due");
  await expect(preview.getByRole("status")).toContainText("Eligible now");
  await expect(preview.getByRole("status")).not.toContainText(
    "Estimated next due",
  );
  await expect(preview.locator("time")).toBeVisible();
  assert(
    await page
      .locator(".mirror-controls form")
      .evaluate((f) => f.scrollWidth <= f.clientWidth + 1),
  );
  async function apply(label = "Save sync settings") {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "PATCH" && r.url().endsWith("/sync"),
      ),
      button(page, label).click(),
    ]);
    assert.equal(response.status(), 200);
    await expect(enabled).toBeEnabled();
    return response.json();
  }
  const full = await apply();
  assert.equal(full.interval_minutes, 60);
  assert.equal(full.schedule_transfer, "large");
  assert(Math.abs(Date.parse(full.next_run_at) - Date.now() - 3600000) < 30000);
  if (await save(other).isEnabled()) await save(other).click();
  await expect(other.getByText(/Sync settings changed/)).toBeVisible();
  await expect(save(other)).toBeDisabled();
  await expect(other.getByLabel("Scheduled interval in minutes")).toHaveValue(
    "1440",
  );
  await reload(other).click();
  await expect(size(other)).toHaveValue("large");
  await expect(other.getByLabel("Scheduled interval in minutes")).toHaveValue(
    "60",
  );
  // Queue a run between Studio's last preview and its settings write.
  let run;
  await page.route(
    "**/sync",
    async (route) => {
      if (route.request().method() === "PATCH") run = await start(url);
      await route.continue();
    },
    { times: 1 },
  );
  await button(page, "Daily").click();
  await save(page).click();
  await expect(page.getByText(/active run or settings changed/)).toBeVisible();
  assert.equal((await saved()).version, full.version);
  assert.equal((await get(url + "/sync/schedule")).active_run_id, run);
  tick();
  await staged(url, run, 10002);
  await publish(url, run);
  assert.equal((await saved()).next_run_at, full.next_run_at);
  await reload(page).click();
  await expect(page.getByLabel("Scheduled interval in minutes")).toHaveValue(
    "60",
  );
  await method.selectOption("incremental");
  await expect(preview).toContainText("Eligible now");
  assert.equal((await apply()).incremental, true);
  const active = await start(url);
  await enabled.uncheck();
  const dialog = page.waitForEvent("dialog");
  const pause = button(page, "Pause sync").click();
  const warning = await dialog;
  assert.match(warning.message(), /Cancel the active sync/);
  await warning.dismiss();
  await pause;
  assert.equal((await get(url + "/sync/schedule")).active_run_id, active);
  page.once("dialog", (d) => d.accept());
  const paused = await apply("Pause sync");
  assert.equal(
    (await get(url + "/sync/runs")).find((r) => r.id === active).state,
    "cancelled",
  );
  assert.equal(paused.published_run_id, run);
  assert.equal(paused.next_run_at, null);
  assert.equal(paused.schedule_transfer, "large");
  assert.equal(paused.enabled, false);
  await enabled.check();
  const resumed = await apply("Resume sync");
  assert(
    resumed.next_run_at &&
      resumed.incremental &&
      resumed.schedule_transfer === "large",
  );
  await button(page, "Manual").click();
  const manual = await apply();
  assert.equal(manual.schedule_transfer, "standard");
  assert.equal(manual.interval_minutes, null);
  console.log(
    "Studio schedule preview, stale draft, active run protection, pause, resume and viewer restrictions passed.",
  );
}
