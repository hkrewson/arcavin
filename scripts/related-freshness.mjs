import { goToPage } from "./workspace-navigation.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

export async function freshnessChecks(context) {
  const {
    base,
    sourceId,
    sourceSql,
    request,
    view,
    viewer,
    owner,
    path,
    runAgent,
    enqueue,
    result,
  } = context;
  const scheduled = process.argv.includes("--schedule-health");
  const { post, get, tick } = snapshotHarness({
    ...context,
    workerSettings: scheduled
      ? ["ARCAVIN_LARGE_SCHEDULES=true", "ARCAVIN_POSTGRES_SNAPSHOTS=true"]
      : [],
  });
  const reader = view.token;
  sourceSql(`CREATE TABLE series(id bigint PRIMARY KEY,title text NOT NULL);
 CREATE TABLE volumes(id bigint PRIMARY KEY,series_id bigint REFERENCES series(id),title text NOT NULL);
 INSERT INTO series VALUES(1,'Northern trails');
 INSERT INTO volumes VALUES(1,1,'Coastal paths');
 GRANT SELECT ON series,volumes TO arcavin_source_reader`);
  runAgent();
  const job = await enqueue(sourceId, {
    operation: "relationships",
    tables: ["series", "volumes"].map((table) => ({ schema: "public", table })),
  });
  const inventory = await result(job);
  assert.equal(inventory.kind, "relationships");
  const imported = await post(path + "/mirrors/batch", {
    source_id: sourceId,
    discovery_id: job.id,
    incremental: true,
    tables: inventory.tables.map((t) => ({
      name: t.table.table === "series" ? "Series catalog" : "Volume catalog",
      source_table: t.table,
      columns: t.columns.map((source) => ({ source, name: source.name })),
    })),
    relationships: inventory.foreign_keys,
  });
  const [edge] = imported.relationship_ids;
  const table = (name) =>
    imported.table_ids[
      inventory.tables.findIndex((t) => t.table.table === name)
    ];
  const parent = table("series"),
    child = table("volumes");
  const url = (id) => path + "/tables/" + id;
  async function advance(id, state) {
    await waitFor(async () => {
      const run = (await get(url(id) + "/sync/runs"))[0];
      assert(
        !["failed", "cancelled"].includes(run.state),
        run.error ?? run.state,
      );
      if (run.state === state) return true;
      // The agent stages the snapshot. Another worker tick could publish it before the assertion.
      if (state !== "staged") tick();
      return false;
    }, "Did not reach " + state);
    return get(url(id));
  }
  const p = await advance(parent, "published");
  await advance(child, "published");
  sourceSql(
    "UPDATE series SET title='Revised title'; INSERT INTO volumes VALUES(2,1,'Forest paths')",
  );
  await post(url(child) + "/sync", {});
  const c = await advance(child, "published");
  if (scheduled) {
    const health = async () =>
      (await get(path + "/sync/health")).find((h) => h.table_id === parent);
    await request(path + "/sync/health", reader, 403);
    await post(
      url(parent) + "/sync",
      {
        expected_version: p.mirror.version,
        enabled: true,
        incremental: false,
        interval_minutes: 15,
        schedule_transfer: "large",
      },
      200,
      "PATCH",
    );
    const due = (minutes) =>
      context.sql(
        `UPDATE metadata.mirrors SET next_run_at=now()-make_interval(mins=>${minutes}) WHERE table_id='${parent}'`,
      );
    due(31);
    assert.equal((await health()).overdue, true);
    // The worker lacks its opt-in. Three slots pass without a run.
    tick([]);
    const blocked = await health();
    assert.equal(
      blocked.mirror.schedule_check.blocked_reason,
      "schedule_transfer_disabled",
    );
    assert.equal(blocked.mirror.schedule_check.missed_intervals, 3);
    assert.equal(
      Date.parse(blocked.mirror.next_run_at) -
        Date.parse(blocked.mirror.schedule_check.due_at),
      45 * 60000,
    );
    assert.equal(blocked.latest_run_id, p.mirror.published_run_id);
    assert.equal(blocked.mirror.state, "published");
    assert.equal(blocked.latest_error, null);
    assert.equal(blocked.overdue, false);
    due(1);
    tick();
  } else await post(url(parent) + "/sync", {});
  const waiting = await advance(parent, "staged");
  if (scheduled) {
    const [run] = await get(url(parent) + "/sync/runs");
    assert(run.scheduled && run.progress.large_transfer);
    assert.equal(waiting.mirror.schedule_check.blocked_reason, null);
    assert.equal(waiting.mirror.schedule_check.missed_intervals, 0);
    assert.equal(waiting.mirror.published_run_id, p.mirror.published_run_id);
  }
  assert(Date.parse(c.mirror.published_at) > Date.parse(p.mirror.published_at));
  const field = (t) => t.fields.find((f) => f.source_column === "title").id;
  const saved = await post(path + "/views", {
    table_id: child,
    name: "Reading list",
    expected_version: 0,
    layout: { hidden: [], filters: [], sorts: [] },
  });
  const root = path + "/views/" + saved.id;
  const grant = (table_id, level, view_id) =>
    request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id,
      level,
      view_id,
    });
  await grant(child, 1, saved.id);
  await grant(child, 1);
  const report =
    root + "?parent_relationship=" + edge + "&group_by=" + field(p);
  await request(report, reader, 403);
  await grant(parent, 1);
  const expected = [c, p].map((t) => ({
    name: t.name,
    parent: t === p,
    captured_at: t.mirror.captured_at,
    published_at: t.mirror.published_at,
  }));
  const grouped = (await request(report, reader)).grouped;
  assert.deepEqual(grouped.mirrors, expected);
  assert.equal(grouped.groups[0].key, "Northern trails");
  assert.equal(grouped.groups[0].records, 2);
  const local = root + "?group_by=" + field(c);
  assert.deepEqual((await request(local, reader)).grouped.mirrors, [
    expected[0],
  ]);
  const panels = [
    {
      wide: true,
      config: {
        group_by: field(p),
        parent_relationship: edge,
        chart: {
          title: "Volumes by series",
          style: "bars",
          order: "high",
          metric: "records",
          showValues: true,
        },
      },
    },
  ];
  const blocks = [{ kind: "count" }];
  const dash = await post(root + "/interfaces", {
    name: "Reading overview",
    expected_version: 0,
    layout: {
      mode: "cards",
      title: field(c),
      details: [],
      page: {
        position: "below",
        sections: [
          { heading: "Volume details", fields: [field(c)], columns: 1 },
        ],
      },
      panels,
      summaries: blocks,
    },
  });
  await post(root + "/interfaces/" + dash.id + "/publication", {
    expected_revision: 0,
    change: { action: "publish", version: 1, people: [viewer.id], groups: [] },
  });
  const dashboard = {
    publication: { id: dash.id, version: 1 },
    expected_version: 1,
    panels,
    filters: [],
  };
  const download = (status) =>
    request(root + "/dashboard/export", reader, status, "POST", {
      dashboard,
      blocks,
    });
  assert.deepEqual((await download(200)).charts[0].grouped.mirrors, expected);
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
    async function login() {
      const page = await browser.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(origin);
      await page.getByText("Use an API token", { exact: true }).click();
      await page.getByLabel("Access token").fill(reader);
      await page.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(
        page.getByText("Access confirmed by the server."),
      ).toBeVisible();
      return page;
    }
    const [page, views] = await Promise.all([login(), login()]);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const choose = (name) =>
      views.getByRole("button", { name, exact: true }).click();
    await goToPage(views, "Views");
    await expect(views.getByRole("button", { name: "Views · Reading list" })).toBeVisible();
    await choose("Summaries");
    await choose("Grouped measures");
    await views.getByLabel("Group source").selectOption(edge);
    const details = views.getByRole("region", { name: "Mirror publications" });
    await expect(details).toContainText(p.name);
    await expect(details).toContainText(c.name);
    await views.setViewportSize({ width: 390, height: 844 });
    await expect(details).toBeVisible();
    assert(
      await views.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    if (!scheduled)
      await details.screenshot({
        path: "docs/evidence/p8-09/grouped-mobile.png",
      });
    await button("Interfaces").click();
    await page
      .getByRole("combobox", { name: "Source view", exact: true })
      .selectOption(saved.id);
    await page
      .getByRole("combobox", { name: "Published interface", exact: true })
      .selectOption(dash.id);
    const grid = page.getByRole("region", { name: "Dashboard charts" });
    const info = grid.getByRole("region", { name: "Mirror publications" });
    await expect(grid).toContainText("Northern trails");
    for (const m of expected) {
      await expect(info).toContainText(m.name);
      await expect(
        info.locator(`time[datetime="${m.published_at}"]`),
      ).toHaveCount(1);
    }
    if (!scheduled)
      await grid.screenshot({ path: "docs/evidence/p8-09/publications.png" });
    const pending = page.waitForEvent("download");
    await button("Export dashboard CSV").click();
    const stream = await (await pending).createReadStream();
    let csv = "";
    for await (const chunk of stream) csv += chunk.toString();
    for (const m of expected) {
      const line = csv
        .split("\r\n")
        .find((l) => l.includes(m.parent ? "Parent mirror" : "Base mirror"));
      assert(
        line?.includes(m.name) &&
          line.includes(m.captured_at) &&
          line.includes(m.published_at),
      );
    }
    assert(csv.includes("Northern trails") && !csv.includes("Revised title"));
    await grant(parent, 0);
    await request(report, reader, 403);
    await download(403);
    assert.deepEqual((await request(local, reader)).grouped.mirrors, [
      expected[0],
    ]);
    await expect(page.getByText(/This publication is unavailable/)).toBeVisible(
      { timeout: 14000 },
    );
    await expect(info).toHaveCount(0);
    await expect(views.locator("body")).not.toContainText(p.name, {
      timeout: 14000,
    });
    await expect(
      views.locator(`time[datetime="${p.mirror.published_at}"]`),
    ).toHaveCount(0);
    await expect(views.locator("body")).not.toContainText("Northern trails");
    await expect(page.locator("body")).not.toContainText(p.name);
    await expect(button("Export dashboard CSV")).toHaveCount(0);
    tick();
    await request(report, reader, 403);
    await download(403);
    const updated = await get(report);
    assert.equal(updated.grouped.groups[0].key, "Revised title");
    assert.notEqual(
      updated.grouped.mirrors[1].published_at,
      p.mirror.published_at,
    );
    console.log(
      "Staged parent stayed private. Studio and CSV matched both publications. Parent revocation cleared the dashboard and blocked export.",
    );
  } finally {
    await browser?.close();
    vite.kill("SIGTERM");
  }
}
