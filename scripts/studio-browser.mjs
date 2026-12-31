import { goToPage, chooseTable } from "./workspace-navigation.mjs";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
export async function studioBrowser({
  base,
  owner,
  view,
  request,
  ws,
  sourceId,
  tick,
}) {
  const root = `/workspaces/${ws}`,
    cmd = (body = {}) => ({ request_id: randomUUID(), ...body }),
    evidence = "docs/evidence/p1-09";
  mkdirSync(evidence, { recursive: true });
  let p = await request(
    root + "/tables",
    owner,
    201,
    "POST",
    cmd({ name: "Studio projects" }),
  );
  p = await request(
    root + `/tables/${p.id}/fields`,
    owner,
    201,
    "POST",
    cmd({ name: "Name", kind: "text", expected_version: p.version }),
  );
  let c = await request(
    root + "/tables",
    owner,
    201,
    "POST",
    cmd({ name: "Studio services" }),
  );
  for (const [name, kind] of [
    ["Name", "text"],
    ["Project", "uuid"],
  ])
    c = await request(
      root + `/tables/${c.id}/fields`,
      owner,
      201,
      "POST",
      cmd({ name, kind, expected_version: c.version }),
    );
  const parent = await request(
    root + `/tables/${p.id}/records`,
    owner,
    201,
    "POST",
    cmd({ values: { [p.fields[0].id]: "HomeLab" } }),
  );
  const cf = c.fields.find((f) => f.name === "Project").id;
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
      stdio: "ignore",
    },
  );
  let browser, debugPage;
  try {
    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch("http://127.0.0.1:5178")).ok) break;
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
      }),
      page = await context.newPage(),
      other = await context.newPage(),
      runtimeErrors = [];
    for (const q of [page, other])
      q.on("pageerror", (e) => runtimeErrors.push(e.message));
    async function login(q, token) {
      await q.goto("http://127.0.0.1:5178");
      await q.getByText("Use an API token", { exact: true }).click();
      await q.getByLabel("Access token").fill(token);
      await q.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(
        q.getByText("Access confirmed by the server."),
      ).toBeVisible();
    }
    context.setDefaultTimeout(12000);
    debugPage = page;
    const nav = async (q, name) => {
      const menu = q.getByRole("button", { name: "Open navigation" });
      if (await menu.isVisible()) await menu.click();
      await q
        .getByRole("navigation", { name: "Primary navigation" })
        .getByRole("button", { name, exact: true })
        .click();
    };
    await login(page, owner);
    await login(other, owner);
    let releaseGraph;
    const graphReady = new Promise((resolve) => {
      releaseGraph = resolve;
    });
    await page.route("**/relationships/graph", async (route) => {
      await graphReady;
      await route.continue();
    });
    await nav(page, "Relationships");
    await expect(
      page.getByText("Loading relationships…", { exact: true }),
    ).toBeVisible();
    releaseGraph();
    await page.getByRole("button", { name: "Advanced", exact: true }).click();
    await expect(
      page.getByText("No table occurrences yet.", { exact: true }),
    ).toBeVisible();
    await page.unroute("**/relationships/graph");
    await nav(other, "Relationships");
    await other.getByRole("button", { name: "Advanced", exact: true }).click();
    await page
      .getByRole("button", { name: "Add table occurrence", exact: true })
      .click();
    await page.getByLabel("Occurrence name").fill("Studio project context");
    await page.getByLabel("Occurrence table").selectOption(p.id);
    await page.getByLabel("Horizontal position").fill("40");
    await page.getByLabel("Vertical position").fill("40");
    await page
      .getByRole("button", { name: "Add occurrence", exact: true })
      .click();
    await expect(
      other
        .locator(".occurrence-node")
        .filter({ hasText: "Studio project context" }),
    ).toBeVisible({ timeout: 12000 });
    await page
      .getByRole("button", { name: "Add table occurrence", exact: true })
      .click();
    await page.getByLabel("Occurrence name").fill("Studio service context");
    await page.getByLabel("Occurrence table").selectOption(c.id);
    await page.getByLabel("Horizontal position").fill("380");
    await page.getByLabel("Vertical position").fill("40");
    await page
      .getByRole("button", { name: "Add occurrence", exact: true })
      .click();
    await page
      .getByRole("button", { name: "New relationship", exact: true })
      .click();
    await page
      .getByLabel("Relationship name", { exact: true })
      .fill("Studio project services");
    await page
      .getByLabel("Parent occurrence")
      .selectOption({ label: "Studio project context" });
    await page
      .getByLabel("Child occurrence")
      .selectOption({ label: "Studio service context" });
    await expect(
      page.getByLabel("Enforcement").locator('option[value="native"]'),
    ).toBeEnabled();
    await page.getByLabel("Enforcement").selectOption("native");
    await page.getByLabel("Child reference field").selectOption(cf);
    await page
      .getByRole("button", { name: "Review relationship", exact: true })
      .click();
    await expect(
      page.getByText("Review before creating", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("0 orphan references · 0 empty references"),
    ).toBeVisible();
    // An intervening schema change invalidates the reviewed table version.
    c = await request(
      root + `/tables/${c.id}`,
      owner,
      200,
      "PATCH",
      cmd({ name: c.name, expected_version: c.version }),
    );
    await page
      .getByRole("button", { name: "Create relationship", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      "conflicts with newer data",
    );
    await expect(
      page.getByRole("button", { name: "Create relationship", exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Review relationship", exact: true })
      .click();
    await expect(
      page.getByText("Review before creating", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Create relationship", exact: true })
      .click();
    await expect(
      other.getByRole("list", { name: "Relationships" }),
    ).toContainText("Studio project services", { timeout: 12000 });
    let graph = await request(root + "/relationships/graph", owner);
    const relation = graph.relationships.find(
      (r) => r.name === "Studio project services",
    );
    expect(relation.kind).toBe("native");
    await page
      .locator(".occurrence-node")
      .filter({ hasText: "Studio project context" })
      .click();
    await page.getByRole("button", { name: "Edit name and position" }).click();
    await page.getByLabel("Occurrence name").fill("Studio project draft");
    await expect
      .poll(() => page.getByLabel("Occurrence name").inputValue(), {
        timeout: 7000,
      })
      .toBe("Studio project draft");
    await page.waitForTimeout(5500);
    await expect(page.getByLabel("Occurrence name")).toHaveValue(
      "Studio project draft",
    );
    await page.getByLabel("Occurrence name").fill("Studio projects");
    await page.getByLabel("Horizontal position").fill("60");
    await page
      .getByRole("button", { name: "Save occurrence", exact: true })
      .click();
    await goToPage(page, "Tables");
    await chooseTable(page, p.id);
    await page
      .getByRole("button", { name: "Open record 1", exact: true })
      .click();
    const related = page.getByRole("region", { name: "Related records" });
    await related
      .getByLabel("Relationship path")
      .selectOption(relation.id + ":children");
    await related
      .getByRole("button", { name: "Create related record", exact: true })
      .click();
    const create = related.getByRole("region", {
      name: "Create related record",
    });
    expect(await create.getByLabel("Project", { exact: true }).count()).toBe(0);
    await create.getByLabel("No value").uncheck();
    await create.getByRole("textbox", { name: /^Name/ }).fill("Studio child");
    await page.waitForTimeout(3500);
    await expect(create.getByRole("textbox", { name: /^Name/ })).toHaveValue(
      "Studio child",
    );
    await create
      .getByRole("button", { name: "Create record", exact: true })
      .click();
    await expect(
      related.getByRole("button", { name: "Studio child", exact: true }),
    ).toBeVisible();
    const child = (
      await request(
        root + `/relationships/${relation.id}/query`,
        owner,
        200,
        "POST",
        { record_id: parent.id, direction: "children" },
      )
    ).records[0];
    expect(child.values[cf]).toBe(parent.id);
    await related
      .getByRole("button", { name: "Studio child", exact: true })
      .click();
    await expect(page.locator(".data-path")).toHaveAttribute(
      "data-table-id",
      c.id,
    );
    await expect(
      page.getByRole("heading", { name: "Record details", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("region", { name: "Related records" })
      .getByLabel("Relationship path")
      .selectOption(relation.id + ":parent");
    await expect(
      page
        .getByRole("region", { name: "Related records" })
        .getByRole("button", { name: "HomeLab", exact: true }),
    ).toBeVisible();
    const drawerDir = "docs/evidence/p2.5-05";
    mkdirSync(drawerDir, { recursive: true });
    const drawer = page.locator(".record-drawer");
    await drawer
      .getByRole("button", { name: "Related records", exact: true })
      .click();
    await page.screenshot({ path: drawerDir + "/relationship.png" });
    await drawer.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.locator(".data-path")).toHaveAttribute(
      "data-table-id",
      p.id,
    );
    await expect(related.getByLabel("Relationship path")).toHaveValue(
      relation.id + ":children",
    );
    const restoredLink = related.getByRole("button", {
      name: "Studio child",
      exact: true,
    });
    await expect(restoredLink).toBeFocused();
    await restoredLink.click();
    await expect(page.locator(".data-path")).toHaveAttribute(
      "data-table-id",
      c.id,
    );
    await related
      .getByLabel("Relationship path")
      .selectOption(relation.id + ":parent");
    // Repeated native edits must use the current revision, without reloading the editor.
    for (let i = 0; i < 2; i++) {
      await related
        .getByRole("button", {
          name: "Remove association with HomeLab",
          exact: true,
        })
        .click();
      await related
        .getByRole("button", { name: "Confirm removal", exact: true })
        .click();
      await expect(
        related.getByText("No related records on this page."),
      ).toBeVisible();
      await related
        .getByRole("button", { name: "Link existing record", exact: true })
        .click();
      await related
        .locator(".link-matches label")
        .filter({ hasText: parent.id.slice(0, 8) })
        .locator("input")
        .check();
      await related
        .getByRole("button", { name: "Confirm link", exact: true })
        .click();
      await expect(
        related.getByRole("button", { name: "HomeLab", exact: true }),
      ).toBeVisible();
    }
    // Create a platform association through Studio, then link/unlink existing rows.
    await nav(page, "Relationships");
    await page.getByRole("button", { name: "Advanced", exact: true }).click();
    await page
      .getByRole("button", { name: "New relationship", exact: true })
      .click();
    await page
      .getByLabel("Relationship name", { exact: true })
      .fill("Studio curated services");
    await page
      .getByLabel("Parent occurrence")
      .selectOption({ label: "Studio projects" });
    await page
      .getByLabel("Child occurrence")
      .selectOption({ label: "Studio service context" });
    await page
      .getByRole("button", { name: "Review relationship", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Create relationship", exact: true })
      .click();
    await expect(page.getByText("Graph changes saved.")).toBeVisible();
    graph = await request(root + "/relationships/graph", owner);
    const platform = graph.relationships.find(
      (r) => r.name === "Studio curated services",
    );
    await goToPage(page, "Tables");
    await chooseTable(page, p.id);
    await page
      .getByRole("button", { name: "Open record 1", exact: true })
      .click();
    await related
      .getByLabel("Relationship path")
      .selectOption(platform.id + ":children");
    await related
      .getByRole("button", { name: "Link existing record", exact: true })
      .click();
    await related
      .locator(".link-matches label")
      .filter({ hasText: child.id.slice(0, 8) })
      .locator("input")
      .check();
    await related
      .getByRole("button", { name: "Confirm link", exact: true })
      .click();
    await expect(
      related.getByRole("button", { name: "Studio child", exact: true }),
    ).toBeVisible();
    await request(root + "/acl", owner, 204, "POST", {
      operation: "view",
      name: "Project explorer",
      table_id: p.id,
      fields: [p.fields[0].id],
    });
    const sourceView = (await request(root + "/views", owner)).find(
      (v) => v.name === "Project explorer",
    );
    const endpoint = root + "/views/" + sourceView.id + "/interfaces";
    const layout = {
      title: p.fields[0].id,
      details: [],
      mode: "cards",
      page: {
        position: "right",
        sections: [
          { heading: "Project", columns: 1, fields: [p.fields[0].id] },
        ],
        collections: [
          { relationship_id: relation.id, children: true },
          { relationship_id: platform.id, children: true },
        ],
      },
    };
    const saved = await request(
      endpoint,
      owner,
      200,
      "POST",
      cmd({ name: "Services", expected_version: 0, layout }),
    );
    for (const invalid of [
      [{ relationship_id: relation.id, children: false }],
      [{ relationship_id: randomUUID(), children: true }],
      Array(2).fill(layout.page.collections[0]),
    ]) {
      await request(
        endpoint,
        owner,
        400,
        "POST",
        cmd({
          name: "Invalid",
          expected_version: 0,
          layout: { ...layout, page: { ...layout.page, collections: invalid } },
        }),
      );
    }
    await nav(other, "Interfaces");
    await other.getByLabel("Source view").selectOption(sourceView.id);
    await other
      .getByRole("combobox", { name: "Layout", exact: true })
      .selectOption(saved.id);
    const lists = other.locator(".linked-list");
    await expect(lists).toHaveCount(2);
    await expect(lists.first()).toContainText("Studio child");
    await expect(lists.last()).toContainText("Studio child");
    await lists
      .first()
      .locator(".linked-entry")
      .filter({ hasText: "Studio child" })
      .click();
    await lists
      .first()
      .getByLabel(/Explore from/)
      .selectOption(relation.id + ":parent");
    await expect(lists.first().locator(".linked-entry")).toContainText(
      "HomeLab",
    );
    await nav(other, "Relationships");
    await other.getByRole("button", { name: "Advanced", exact: true }).click();
    await page.screenshot({
      path: evidence + "/related-desktop.png",
      fullPage: true,
    });
    await related
      .getByRole("button", {
        name: "Remove association with Studio child",
        exact: true,
      })
      .click();
    await related
      .getByRole("button", { name: "Confirm removal", exact: true })
      .click();
    await expect(
      related.getByText("Association removed. Both records are retained."),
    ).toBeVisible();
    expect(
      (await request(root + `/tables/${c.id}/records/${child.id}`, owner)).id,
    ).toBe(child.id);
    // Reader permission loss removes a target's rows, without overwriting the record form.
    const viewer = (await request("/me", view.token)).principal_id;
    for (const t of [p, c])
      await request(
        root + `/tables/${t.id}/grants/${viewer}`,
        owner,
        204,
        "PUT",
        { actions: ["table_read"] },
      );
    const reader = await context.newPage();
    await login(reader, view.token);
    await nav(reader, "Relationships");
    await reader.getByRole("button", { name: "Advanced", exact: true }).click();
    expect(
      await reader
        .getByRole("button", { name: "New relationship", exact: true })
        .count(),
    ).toBe(0);
    await goToPage(reader, "Tables");
    await chooseTable(reader, p.id);
    await reader
      .getByRole("button", { name: "Open record 1", exact: true })
      .click();
    const rr = reader.getByRole("region", { name: "Related records" });
    await rr
      .getByLabel("Relationship path")
      .selectOption(relation.id + ":children");
    await expect(
      rr.getByRole("button", { name: "Studio child", exact: true }),
    ).toBeVisible();
    expect(
      await rr
        .getByRole("button", { name: "Create related record", exact: true })
        .count(),
    ).toBe(0);
    await request(
      root + `/tables/${c.id}/grants/${viewer}`,
      owner,
      204,
      "PUT",
      { actions: [] },
    );
    await expect(
      rr.getByRole("button", { name: "Studio child", exact: true }),
    ).toHaveCount(0, { timeout: 12000 });
    await expect(
      reader
        .getByRole("navigation", { name: "Primary navigation" })
        .getByRole("button", { name: "Sources", exact: true }),
    ).toHaveCount(0);
    await expect(reader.locator(".agent-admin")).toHaveCount(0);
    await reader.close();
    // Discover a real remote source, create its mirror and configure its schedule.
    await nav(page, "Sources");
    await (await import("./agent-browser.mjs")).agentBrowser(page);
    await expect(page.getByLabel("Configured source")).toHaveValue(sourceId);
    await expect(page.getByText("Source tables discovered.")).toBeVisible({
      timeout: 15000,
    });
    await page
      .getByRole("button", { name: "public.inventory", exact: true })
      .click();
    await expect(page.getByLabel("Include id", { exact: true })).toBeDisabled();
    await page.getByLabel("Include amount").uncheck();
    await page.getByLabel("Field name for label").fill("Description");
    await page.getByRole("button", { name: "Preview rows" }).click();
    const sample = page.getByRole("dialog", { name: "public.inventory" });
    await expect(
      sample.getByRole("cell", { name: "returned", exact: true }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      sample.getByRole("columnheader", { name: "amount" }),
    ).toHaveCount(0);
    await sample.getByRole("button", { name: "Close preview" }).click();
    await expect(sample).toHaveCount(0);
    await page.getByLabel("Mirror name").fill("Studio inventory mirror");
    await page
      .getByRole("button", { name: "Create mirror", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Studio inventory mirror",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByText("Sync settings and run history", { exact: true })
      .click();
    await expect(page.getByLabel("Sync method")).toHaveValue("incremental");
    await page.getByLabel("Sync method").selectOption("full");
    await page.getByRole("button", { name: "15 min", exact: true }).click();
    await expect(page.getByLabel("Scheduled interval in minutes")).toHaveValue(
      "15",
    );
    await page
      .getByRole("button", { name: "Save sync settings", exact: true })
      .click();
    await expect(
      page.getByText("Sync settings saved.", { exact: true }),
    ).toBeVisible();
    const mirrorId = await page
      .locator(".data-path")
      .getAttribute("data-table-id");
    expect(
      (await request(root + `/tables/${mirrorId}`, owner)).mirror
        .interval_minutes,
    ).toBe(15);
    await page.getByRole("button", { name: "Sync now", exact: true }).click();
    for (let i = 0; i < 30; i++) {
      tick();
      if (
        (await request(root + `/tables/${mirrorId}/sync/runs`, owner)).some(
          (r) => r.state === "published",
        )
      )
        break;
      await page.waitForTimeout(200);
    }
    const imported = await request(root + `/tables/${mirrorId}`, owner);
    expect(imported.fields.map((f) => [f.source_column, f.name])).toEqual([
      ["id", "id"],
      ["label", "Description"],
    ]);
    await expect(page.getByText("returned", { exact: true })).toBeVisible({
      timeout: 12000,
    });
    if (
      !(await page.locator("details.mirror-controls").evaluate((el) => el.open))
    )
      await page
        .getByText("Sync settings and run history", { exact: true })
        .click();
    await expect(page.getByText(/published ·/)).toBeVisible({ timeout: 12000 });
    await expect(page.getByText(/Next scheduled run/)).toBeVisible();
    await expect(page.getByText(/1 new · 0 updated/)).toBeVisible();
    await page
      .locator("details.mirror-controls")
      .screenshot({ path: "docs/evidence/p2-09/sync.png" });
    const runFilter = page.getByLabel("Filter sync runs");
    await runFilter.selectOption("scheduled");
    await expect(page.getByText("No matching runs.")).toBeVisible();
    await runFilter.selectOption("manual");
    await expect(page.getByText(/1 new · 0 updated/)).toBeVisible();
    const syncDir = "docs/evidence/p2.5-07";
    mkdirSync(syncDir, { recursive: true });
    await page
      .locator("details.mirror-controls")
      .screenshot({ path: syncDir + "/history.png" });
    await nav(page, "Synchronization");
    const failedMirror = page.getByRole("article", {
      name: "Inventory mirror",
      exact: true,
    });
    await expect(failedMirror).toContainText("Needs attention");
    await failedMirror.getByRole("button", { name: "Run history" }).click();
    await expect(failedMirror.locator(".sync-log")).toContainText(
      "Access changed",
    );
    const recovery = page.waitForResponse(
      (r) => r.url().endsWith("/sync") && r.request().method() === "POST",
      { timeout: 10000 },
    );
    await failedMirror
      .getByRole("button", { name: "Retry sync", exact: true })
      .click();
    const response = await recovery;
    expect(response.status()).toBe(200);
    const attempt = await response.json();
    for (let i = 0; i < 30; i++) {
      tick();
      if (
        (await request(root + `/tables/${attempt.table_id}`, owner)).mirror
          .published_run_id === attempt.id
      )
        break;
      await page.waitForTimeout(150);
    }
    const recovered = (await request(root + "/sync/health", owner)).find(
      (h) => h.table_id === attempt.table_id,
    );
    expect(recovered.mirror.published_run_id).toBe(attempt.id);
    expect(recovered.mirror.last_error).toBeNull();
    console.log("Studio recovery after a revoked token passed.");
    const mirrorSearch = page.getByLabel("Find mirrors");
    await mirrorSearch.fill("Unmatched query");
    await expect(page.getByText("No matching mirrors.")).toBeVisible();
    await mirrorSearch.fill("Studio inventory");
    const summary = page.getByRole("article", {
      name: "Studio inventory mirror",
      exact: true,
    });
    await expect(summary).toContainText("Every 15 min");
    await expect(summary).toContainText("public.inventory");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const syncScan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(
        syncScan.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      ).toEqual([]);
      await page.screenshot({ path: syncDir + "/sync-" + width + ".png" });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await summary.getByRole("button", { name: "Open table" }).click();
    await expect(page.locator(".data-path")).toHaveAttribute(
      "data-table-id",
      mirrorId,
    );
    await page
      .getByText("Sync settings and run history", { exact: true })
      .click();
    await page.getByRole("button", { name: "Review source schema" }).click();
    await expect(page.getByLabel("Include label")).toBeDisabled({
      timeout: 15000,
    });
    await expect(page.getByLabel("Include amount")).not.toBeChecked();
    await page.getByLabel("Include amount").check();
    await page.getByLabel("Field name for amount").fill("Amount");
    await page.getByRole("button", { name: "Apply mapping and sync" }).click();
    await expect(
      page.getByText("Mapping saved. Full sync queued."),
    ).toBeVisible();
    for (let i = 0; i < 30; i++) {
      tick();
      const latest = await request(root + `/tables/${mirrorId}`, owner);
      if (latest.mirror.published_run_id !== imported.mirror.published_run_id)
        break;
      await page.waitForTimeout(200);
    }
    const evolved = await request(root + `/tables/${mirrorId}`, owner);
    expect(evolved.mirror.published_run_id).not.toBe(
      imported.mirror.published_run_id,
    );
    expect(evolved.mirror.interval_minutes).toBe(15);
    expect(evolved.fields.map((f) => f.name)).toEqual([
      "id",
      "Description",
      "Amount",
    ]);
    expect(evolved.fields.slice(0, 2).map((f) => f.id)).toEqual(
      imported.fields.map((f) => f.id),
    );
    console.log(
      "Studio source review and backfill preserved mapped fields and schedule.",
    );
    // A disconnected graph keeps an explicit stale notice and can reconnect.
    await nav(page, "Relationships");
    await page.getByRole("button", { name: "Advanced", exact: true }).click();
    await page.route("**/relationships/graph", (r) => r.abort());
    await page
      .getByRole("button", { name: "Reload graph", exact: true })
      .click();
    await expect(
      page.getByText(
        "Graph updates interrupted. Displayed data may be out of date.",
      ),
    ).toBeVisible();
    await page.screenshot({
      path: evidence + "/interrupted.png",
      fullPage: true,
    });
    await page.unroute("**/relationships/graph");
    await page
      .getByRole("button", { name: "Reload graph", exact: true })
      .click();
    await expect(
      page.getByText("Graph updates connected", { exact: true }),
    ).toBeVisible();
    await page.getByLabel("Find occurrences").fill("Studio");
    await page
      .getByRole("list", { name: "Relationships" })
      .getByRole("button")
      .filter({ hasText: "Studio project services" })
      .click();
    const scans = [];
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(scan.violations).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      scans.push({
        viewport: `${viewport.width}x${viewport.height}`,
        violations: scan.violations.length,
      });
      await page.screenshot({
        path: `${evidence}/${viewport.width === 1440 ? "graph-desktop" : "graph-mobile"}.png`,
        fullPage: true,
      });
    }
    await page.getByLabel("Find occurrences").focus();
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(
        () => getComputedStyle(document.activeElement).outlineStyle,
      ),
    ).not.toBe("none");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(
      await page.evaluate(
        () => matchMedia("(prefers-reduced-motion: reduce)").matches,
      ),
    ).toBe(true);
    await goToPage(page, "Tables");
    await chooseTable(page, p.id);
    await page
      .getByRole("button", { name: "Open record 1", exact: true })
      .click();
    await related
      .getByLabel("Relationship path")
      .selectOption(relation.id + ":children");
    await expect(
      related.getByRole("button", { name: "Studio child", exact: true }),
    ).toBeVisible();
    const mobileScan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(mobileScan.violations).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: evidence + "/related-mobile.png",
      fullPage: true,
    });
    await page.screenshot({ path: drawerDir + "/phone.png" });
    await (
      await import("./related-field-browser.mjs")
    ).relatedFieldBrowser({
      page,
      p,
      c,
      child,
      relation,
      request,
      root,
      cmd,
      owner,
      related,
    });
    await nav(other, "Interfaces");
    await other.getByLabel("Source view").selectOption(sourceView.id);
    await other
      .getByRole("combobox", { name: "Layout", exact: true })
      .selectOption(saved.id);
    for (const [list, name] of [
      [lists.first(), "Native service"],
      [lists.last(), "Linked service"],
    ]) {
      await list.getByRole("button", { name: "Add linked record" }).click();
      const form = other.getByRole("dialog", { name: "Add linked record" });
      await expect(form).toContainText("HomeLab");
      if (name === "Native service")
        await expect(
          form.getByRole("textbox", { name: /^Project/ }),
        ).toHaveCount(0);
      await form.getByRole("textbox", { name: /^Name/ }).fill(name);
      await form.getByRole("button", { name: "Create record" }).click();
      await expect(list).toContainText(name);
    }
    await page
      .locator(".record-editor")
      .getByRole("textbox", { name: /^Name/ })
      .fill("HomeLab");
    page.once("dialog", (d) => d.accept());
    await page
      .getByRole("button", { name: "Close drawer", exact: true })
      .click();
    await nav(page, "Relationships");
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("New relationship").click();
    const manager = page.locator("dialog.rel-panel");
    await manager.getByLabel("From table").selectOption(p.id);
    await manager.getByLabel("Link to table").selectOption(c.id);
    await manager.getByLabel("Multiple records").check();
    await manager.getByLabel("Relationship name").fill("Additional services");
    await manager
      .getByLabel("Field name", { exact: true })
      .fill("Additional service links");
    await manager.getByLabel(/Add reverse link/).check();
    await manager
      .getByLabel("Reverse field name")
      .fill("Additional project links");
    await button("Create relationship").click();
    await expect(manager).toContainText("Additional project links");
    await expect(manager).toContainText("Additional service links");
    await button("Edit relationship").click();
    await manager.getByLabel("Description").fill("Optional assignments");
    await button("Save changes").click();
    await expect(manager.locator("p")).toContainText(["Optional assignments"]);
    await button("Show in diagram").click();
    await expect(page.locator(".rel-node").first()).toBeVisible();
    await button("Fit").click();
    await button("List").click();
    await page.getByLabel("Search relationships").fill("Optional assignments");
    await page.locator("button.rel-row").click();
    await button("Remove relationship").click();
    await manager
      .getByLabel("Type Additional services to confirm")
      .fill("Additional services");
    await button("Confirm removal").click();
    await expect(manager).not.toContainText("Additional services");
    await button("Close relationships").click();
    await chooseTable(page, p.id);
    await button("Add field at end").click();
    const editor = page.getByRole("dialog");
    await editor.getByLabel("Field name").fill("Service references");
    await editor.locator('[data-kind="linked_record"]').click();
    await button("New relationship").click();
    await editor.getByLabel("Link to table").selectOption(c.id);
    await editor.getByLabel("Relationship name").fill("Project references");
    await button("Create relationship and field").click();
    await expect(editor).toHaveCount(0);
    await button("Table relationships").click();
    await manager.getByText("Project references", { exact: true }).click();
    await expect(manager).toContainText("Service references");
    await button("Add field in Studio projects").click();
    await expect(
      editor
        .getByLabel("Relationship", { exact: true })
        .locator("option:checked"),
    ).toContainText("Project references");
    expect(runtimeErrors).toEqual([]);
    writeFileSync(
      evidence + "/browser.json",
      JSON.stringify(
        {
          scans,
          runtimeErrors,
          checks: [
            "occurrence creation and persisted layout",
            "native review/apply and stale schema rejection",
            "two-client live graph update",
            "draft survives polling",
            "contextual creation supplies native key",
            "related record navigation in both directions",
            "platform link/unlink retains records",
            "repeated native parent changes use current revisions",
            "reader access and target revocation",
            "source discovery/mirror configuration and live publication",
            "stale/reconnected graph",
            "keyboard focus and reduced motion",
            "desktop/mobile accessibility",
          ],
        },
        null,
        2,
      ) + "\n",
    );
    console.log("P1-09 live Studio browser workflows passed");
  } catch (e) {
    await debugPage
      ?.screenshot({ path: evidence + "/failure.png", fullPage: true })
      .catch(() => {});
    throw e;
  } finally {
    await browser?.close();
    vite.kill("SIGTERM");
  }
}
