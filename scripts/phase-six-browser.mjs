import { goToPage } from "./workspace-navigation.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createServer } from "vite";

// Only used with the isolated identity harness and its disposable workspace.
export async function checkBoard({
  base,
  owner,
  path,
  request,
  viewer,
  reader,
}) {
  const create = (endpoint, body, status = 201) =>
    request(endpoint, owner, status, "POST", {
      request_id: randomUUID(),
      ...body,
    });
  let table = await create(path + "/tables", { name: "Board projects" });
  const url = path + "/tables/" + table.id;
  for (const [name, kind, options] of [
    ["Name", "text", []],
    ["Status", "single_select", ["Planned", "In progress", "Approved"]],
    ["Active", "checkbox", []],
    ["Review date", "date", []],
  ]) {
    table = await create(url + "/fields", {
      name,
      kind,
      options,
      expected_version: table.version,
    });
  }
  const [name, stage, active] = table.fields.map((f) => f.id);
  const record = await create(url + "/records", {
    values: { [name]: "Greenhouse", [stage]: "Planned", [active]: true },
  });
  const view = await create(
    path + "/views",
    {
      name: "Active projects",
      table_id: table.id,
      expected_version: 0,
      layout: {
        hidden: [active],
        filters: [{ field: active, op: "eq", value: "true" }],
        sorts: [{ field: name, descending: false }],
      },
    },
    200,
  );
  const row = () => request(url + "/records/" + record.id, owner);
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
    const context = await browser.newContext({
      hasTouch: true,
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
    await page.getByText("Use an API token", { exact: true }).click();
    await page.getByLabel("Access token").fill(owner);
    await button("Connect").click();
    await page.locator(".signed-in").waitFor();
    await goToPage(page, "Views");
    await page.locator(".vm-custom, .vm-temporary summary").first().click();
    await button("Board").tap();
    const lane = (name) => page.getByRole("region", { name, exact: true });
    await expect(lane("Planned")).toContainText("Greenhouse");
    await expect(page.getByLabel("Lanes by").locator("option")).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    const scan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    assert.deepEqual(
      scan.violations.map((v) => v.id),
      [],
    );
    await button("Open Greenhouse").tap();
    await expect(page.locator(".record-editor")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".record-editor")).toBeHidden();
    await page.setViewportSize({ width: 1440, height: 900 });
    await button("Open Greenhouse").dragTo(lane("Approved"));
    await expect(button("Confirm move")).toBeEnabled();
    assert.equal((await row()).revision, 1);
    await button("Confirm move").click();
    await expect(lane("Approved")).toContainText("Greenhouse");
    const moved = await row();
    assert.deepEqual(moved.values, { ...record.values, [stage]: "Approved" });
    assert.equal(moved.revision, 2);
    await button("Add record to In progress").click();
    const editor = page.locator(".record-editor");
    await expect(editor.getByLabel("Starting values")).toContainText(
      "Board lane",
    );
    const input = editor.getByRole("textbox", { name: /Name/ });
    if (await input.isDisabled())
      await editor
        .locator(`[data-record-field="${name}"]`)
        .getByLabel("No value")
        .uncheck();
    await input.fill("Herb garden");
    await button("Create record").click();
    await expect(lane("In progress")).toContainText("Herb garden");
    const saved = await request(path + "/views/" + view.id, owner);
    const added = saved.page.records.find(
      (r) => r.values[name] === "Herb garden",
    );
    assert.equal(added.values[stage], "In progress");
    assert.equal(added.values[active], true);
    const root = path + "/views/" + view.id;
    await button("Shared layout").click();
    await page.getByLabel("Compact cards").check();
    await button("Save shared layout").click();
    const compact = page.locator(".view-board");
    await expect(compact).toHaveAttribute("data-compact", "true");
    await button("My layout").click();
    await page.getByLabel("Compact cards").uncheck();
    await button("Save my layout").click();
    await expect(compact).toHaveAttribute("data-compact", "false");
    await goToPage(page, "Tables");
    await goToPage(page, "Views");
    await expect(compact).toHaveAttribute("data-compact", "false");
    await button("My layout").click();
    await button("Use shared layout").click();
    await expect(compact).toHaveAttribute("data-compact", "true");
    const route = root + "/board-layout";
    const initial = (await request(root, owner)).board_layouts;
    assert.equal(initial.personal.version, 2);
    assert.equal(initial.personal.layout, null);
    const draft = initial.shared.layout;
    assert.equal(draft.title, name);
    const put = (
      token,
      expected_version,
      shared,
      layout,
      status = 200,
      request_id = randomUUID(),
    ) =>
      request(route, token, status, "PUT", {
        request_id,
        expected_version,
        shared,
        layout,
        reset: !layout,
      });
    await put(owner, 1, false, draft, 409);
    await put(owner, 2, false, { ...draft, lane: active }, 400);
    await put(owner, 2, false, { ...draft, details: [name] }, 400);
    await put(owner, 2, false, { ...draft, details: [active] }, 400);
    await request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id: table.id,
      view_id: view.id,
      level: 1,
    });
    const prefs = async () => (await request(root, reader)).board_layouts;
    assert.equal((await prefs()).personal.version, 0);
    assert.deepEqual((await prefs()).shared.layout, draft);
    await put(reader, 1, true, draft, 403);
    const key = randomUUID();
    for (let n = 0; n < 2; n++)
      assert.equal(
        await put(reader, 0, false, { ...draft, compact: false }, 200, key),
        1,
      );
    assert.equal((await prefs()).personal.layout.compact, false);
    assert.deepEqual((await request(root, owner)).board_layouts, initial);
    console.log(
      "Shared layout, personal override, reopening, reset, isolation, replay and conflict checks passed.",
    );
    const endpoint = root + "?board=" + stage;
    await request(root + "?board=" + active, owner, 403);
    await request(root + "?board=" + name, owner, 400);
    await request(endpoint + "&pages=0,1", owner, 400);
    await request(endpoint + "&limit=10", owner, 400);
    for (const [status, count] of [
      ["Planned", 61],
      ["In progress", 40],
    ]) {
      await request(url + "/records/batch", owner, 200, "POST", {
        request_id: randomUUID(),
        expected_version: table.version,
        change: {
          operation: "create",
          rows: Array.from({ length: count }, (_, i) => ({
            [name]: status + " " + String(i + 1).padStart(2, "0"),
            [stage]: status,
            [active]: true,
          })),
        },
      });
    }
    await create(url + "/records", {
      values: { [name]: "Excluded", [active]: false },
    });
    await create(url + "/records", {
      values: { [name]: "Blank", [active]: true },
    });
    const all = await create(
      path + "/views",
      {
        name: "All projects",
        table_id: table.id,
        expected_version: 0,
        layout: { hidden: [], filters: [], sorts: [] },
      },
      200,
    );
    await create(url + "/records", { values: { [name]: "No checkbox" } });
    const flags = await request(
      path + "/views/" + all.id + "?board=" + active,
      owner,
    );
    assert.deepEqual(flags.board.counts, [1, 104, 1]);
    const first = await request(endpoint, owner);
    assert.deepEqual(first.board.counts, [61, 41, 1, 1]);
    assert.equal(first.page.records.length, 42);
    const seen = new Set();
    for (let i = 0; i < 4; i++) {
      const slice = await request(endpoint + "&pages=" + i + ",1,0,0", owner);
      assert.deepEqual(slice.board.pages, [i, 1, 0, 0]);
      for (const r of slice.page.records.filter(
        (r) => r.values[stage] === "Planned",
      )) {
        assert(!seen.has(r.id));
        seen.add(r.id);
      }
    }
    assert.equal(seen.size, 61);
    await button("Refresh").click();
    await expect(page.locator(".board-note")).toContainText("104 records");
    await button("Next page in In progress").click();
    await expect(lane("In progress")).toContainText("21–40 of 41");
    for (let i = 1; i <= 3; i++) {
      await button("Next page in Planned").click();
      await expect(lane("Planned")).toContainText(20 * i + 1 + "–");
    }
    await expect(lane("In progress")).toContainText("21–40 of 41");
    await button("Move Planned 61").click();
    await page
      .getByRole("combobox", { name: "Move to" })
      .selectOption({ label: "Approved" });
    await button("Confirm move").click();
    await expect(lane("Planned")).toContainText("41–60 of 60");
    await expect(lane("Approved")).toContainText("Planned 61");
    await expect(lane("In progress")).toContainText("21–40 of 41");
    await button("Previous page in Planned").click();
    await expect(lane("Planned")).toContainText("21–40 of 60");
    await page.locator(".vm-custom, .vm-temporary summary").first().click();
    await button("Grid").click();
    await expect(page.getByText("100 on this page")).toBeVisible();
    const denyField = (field_id, level) =>
      request(path + "/acl", owner, 204, "POST", {
        operation: "rule",
        principal_id: viewer.id,
        table_id: table.id,
        field_id,
        level,
      });
    const unsorted = path + "/views/" + all.id;
    await request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id: table.id,
      view_id: all.id,
      level: 1,
    });
    await request(unsorted + "/board-layout", owner, 200, "PUT", {
      request_id: randomUUID(),
      expected_version: 0,
      shared: true,
      reset: false,
      layout: { ...draft, details: [active] },
    });
    await denyField(name, 0);
    await request(root, reader, 403);
    const redacted = async () =>
      (await request(unsorted, reader)).board_layouts.shared.layout;
    assert.equal((await redacted()).title, null);
    await denyField(active, 0);
    assert.deepEqual((await redacted()).details, []);
    await denyField(active, null);
    await denyField(name, null);
    await denyField(stage, 0);
    assert.equal((await prefs()).personal.layout, null);
    assert.equal((await prefs()).shared.layout, null);
    await denyField(stage, null);
    const current = await request(url, owner);
    await request(url + "/fields/" + stage, owner, 200, "PATCH", {
      request_id: randomUUID(),
      name: "Stage renamed",
      expected_version: current.version,
    });
    assert.equal((await prefs()).personal.layout.lane, stage);
    console.log("Field revocation, restored access and rename passed.");
    console.log(
      "Whole-view counts, scoped fields, independent pages and last-card moves passed.",
    );
    console.log(
      "Board passed drag confirmation, scoped move and creation with a hidden filter.",
    );
    const dated = await request(url, owner);
    const date = dated.fields.find((f) => f.name === "Review date").id;
    const reviews = Array.from({ length: 26 }, (_, i) => ({
      [name]: "Review " + String(i + 1).padStart(2, "0"),
      [date]: "2028-02-29",
      [active]: true,
    }));
    await request(url + "/records/batch", owner, 200, "POST", {
      request_id: randomUUID(),
      expected_version: dated.version,
      change: {
        operation: "create",
        rows: [
          ...reviews,
          { [name]: "Private", [date]: "2028-02-29", [active]: false },
          { [name]: "First of March", [date]: "2028-03-01", [active]: true },
          { [name]: "Next week", [date]: "2028-03-06", [active]: true },
        ],
      },
    });
    const cal = root + "?calendar=" + date + "&start=2028-02-28&days=7&day=1";
    const slice = await request(cal, owner);
    assert.deepEqual(slice.calendar.counts, [0, 26, 1, 0, 0, 0, 0, 104]);
    assert.equal(slice.page.records.length, 28);
    const last = await request(cal + "&agenda=20", owner);
    assert.equal(last.calendar.agenda, 1);
    assert.equal(last.page.records[0].values[name], "Review 26");
    await request(cal.replace("days=7", "days=400"), owner, 400);
    await request(cal.replace("day=1", "day=8"), owner, 400);
    await request(cal.replace(date, name), owner, 400);
    await request(cal.replace(date, active), owner, 403);
    await request(cal + "&board=" + stage, owner, 400);
    await denyField(date, 0);
    await request(cal, reader, 403);
    await denyField(date, null);
    await button("Refresh").click();
    await button("Summaries").click();
    await button("Time series").click();
    const plot = page.getByRole("region", { name: "Chart values" });
    await expect(plot).toContainText("2028-02");
    await expect(page.getByLabel("Chart order")).toBeDisabled();
    await page
      .getByRole("combobox", { name: "Periods", exact: true })
      .selectOption("3");
    await expect(plot.locator("strong")).toHaveText(["No records", "26", "2"]);
    await page.getByLabel("Calendar period").selectOption("week");
    await expect(plot).toContainText("Week of 2028-02-28");
    await expect(plot.locator("strong")).toHaveText(["No records", "27", "1"]);
    const contributors = page.getByRole("dialog", {
      name: "Contributing records",
    });
    const week = plot.getByRole("button", { name: "Week of 2028-02-28" });
    await week.click();
    await expect(contributors.locator("tbody tr")).toHaveCount(25);
    await button("Next records").click();
    await expect(contributors.locator("tbody tr")).toHaveCount(2);
    await button("Previous records").click();
    await expect(contributors.locator("tbody tr")).toHaveCount(25);
    await button("Back to report").click();
    await expect(week).toBeFocused();
    await page.getByLabel("Report name").fill("Weekly reviews");
    await button("Save report").click();
    await expect(button("Reload report")).toBeVisible();
    await page
      .getByRole("combobox", { name: "End at", exact: true })
      .selectOption("today");
    await page
      .getByRole("combobox", { name: "Time zone", exact: true })
      .selectOption("UTC");
    await button("Reload report").click();
    await expect(plot.locator("strong")).toHaveText(["No records", "27", "1"]);
    await button("Grouped measures").click();
    await expect(
      page.getByRole("region", { name: "Grouped results" }),
    ).toContainText("No records");
    await button("Summaries").click();
    await page.locator(".vm-custom, .vm-temporary summary").first().click();
    await button("Calendar").click();
    await page.getByLabel("Go to date").fill("2028-02-29");
    const agenda = page.getByRole("region", { name: "Agenda" });
    await expect(agenda).toContainText("Review 01");
    await button("Next agenda page").click();
    await expect(agenda).toContainText("Review 26");
    await button("Review 26").click();
    await expect(page.locator(".record-drawer")).toBeVisible();
    await page.keyboard.press("Escape");
    const review = last.page.records[0];
    const loadReview = () => request(url + "/records/" + review.id, owner);
    const destination = page.locator(".cal-day").nth(31);
    await button("Review 26").dragTo(destination);
    await expect(page.locator(".cal-diff")).toContainText("2028-03-02");
    assert.equal((await loadReview()).revision, review.revision);
    await button("Cancel").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    assert.equal((await loadReview()).revision, review.revision);
    await button("Review 26").dragTo(destination);
    await button("Confirm change").click();
    await expect(page.getByLabel("Go to date")).toHaveValue("2028-03-02");
    assert.deepEqual((await loadReview()).values, {
      ...review.values,
      [date]: "2028-03-02",
    });
    await button("Reschedule Review 26").click();
    await page.getByLabel("Move to Unscheduled").check();
    await button("Confirm change").click();
    await expect(agenda).toContainText("Unscheduled · 105");
    assert.equal((await loadReview()).values[date], null);
    await button("Schedule Greenhouse").click();
    await page.getByLabel("New date").fill("2028-03-03");
    await button("Confirm change").click();
    await expect(page.getByLabel("Go to date")).toHaveValue("2028-03-03");
    await expect(button("Greenhouse")).toBeVisible();
    assert.equal((await row()).values[date], "2028-03-03");
    await button("+ Add on this date").click();
    await expect(editor.getByLabel("Starting values")).toContainText(
      "Calendar date",
    );
    await expect(editor.locator('input[type="date"]')).toHaveValue(
      "2028-03-03",
    );
    if (await input.isDisabled())
      await editor
        .locator(`[data-record-field="${name}"]`)
        .getByLabel("No value")
        .uncheck();
    await input.fill("Planning meeting");
    await button("Create record").click();
    await expect(button("Planning meeting")).toBeVisible();
    const created = (
      await request(cal.replace("day=1", "day=4"), owner)
    ).page.records.find((r) => r.values[name] === "Planning meeting");
    assert.equal(created.values[active], true);
    assert.equal(created.values[date], "2028-03-03");
    console.log(
      "Date drag, cancellation, confirmation, unscheduling, scheduling and contextual creation passed.",
    );
    const chip = page
      .locator(".cal-chip")
      .filter({ hasText: "Planning meeting" });
    await chip.dragTo(page.locator(".cal-day").nth(5));
    await expect(page.locator(".cal-diff")).toContainText("2028-03-04");
    // Commit another edit between opening the proposal and submitting it.
    const recordPath = url + "/records/" + created.id;
    await request(recordPath, owner, 200, "PATCH", {
      request_id: randomUUID(),
      expected_revision: created.revision,
      values: { [date]: "2028-03-05" },
    });
    await button("Confirm change").click();
    await expect(page.getByRole("alert")).toContainText(
      "record or view changed",
    );
    assert.equal((await request(recordPath, owner)).values[date], "2028-03-05");
    console.log("A concurrent schedule edit survived a stale drag proposal.");
    await button("Week").click();
    await expect(page.locator(".cal-day")).toHaveCount(7);
    await button("Next week").click();
    await expect(page.locator(".cal-grid")).toContainText("Next week");
    await button("Unscheduled · 104").click();
    await expect(agenda).toContainText("1–25 of 104");
    await page.locator(".vm-custom, .vm-temporary summary").first().click();
    await button("Grid").click();
    await expect(page.getByText("100 on this page")).toBeVisible();
    console.log(
      "Calendar passed leap day, filters, permissions, paging, drawer, week navigation and unscheduled checks.",
    );
    await (
      await import("./timeline-browser.mjs")
    ).checkTimeline({ page, path, create, request, owner, reader, viewer });
    await (
      await import("./gallery-browser.mjs")
    ).checkGallery({ page, path, create, request, owner, reader, viewer });
    await (
      await import("./summaries-browser.mjs")
    ).checkSummaries({ page, path, create, request, owner, reader, viewer });
    await (
      await import("./parent-reports-browser.mjs")
    ).checkParentReports({
      page,
      path,
      create,
      request,
      owner,
      reader,
      viewer,
    });
    await (
      await import("./visual-interface-browser.mjs")
    ).checkVisualInterfaces({
      page,
      path,
      create,
      request,
      owner,
      reader,
      viewer,
    });
  } finally {
    await browser?.close();
    await server.close();
  }
}
