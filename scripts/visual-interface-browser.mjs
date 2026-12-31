import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function checkVisualInterfaces({
  page,
  path,
  create,
  request,
  owner,
  reader,
  viewer,
}) {
  let table = await create(path + "/tables", { name: "Volunteer projects" });
  const url = path + "/tables/" + table.id;
  for (const [name, kind] of [
    ["Project", "text"],
    ["Stage", "single_select"],
    ["Start", "date"],
    ["Finish", "date"],
    ["Artwork", "attachment"],
    ["Team", "text"],
    ["Restricted", "date"],
  ]) {
    table = await create(url + "/fields", {
      name,
      kind,
      options: kind === "single_select" ? ["Planning", "Active"] : [],
      expected_version: table.version,
    });
  }
  const [title, lane, start, finish, cover, team, hidden] = table.fields.map(
    (f) => f.id,
  );
  const view = await create(
    path + "/views",
    {
      name: "Project directory",
      table_id: table.id,
      expected_version: 0,
      layout: {
        hidden: [hidden],
        filters: [],
        sorts: [{ field: title, descending: false }],
      },
    },
    200,
  );
  const root = path + "/views/" + view.id;
  const data = await page.evaluate(
    () => document.createElement("canvas").toDataURL().split(",")[1],
  );
  for (const [name, stage, unit] of [
    ["Community garden", "Planning", "North"],
    ["Reading room", "Active", "South"],
  ]) {
    await create(url + "/records", {
      values: {
        [title]: name,
        [lane]: stage,
        [team]: unit,
        [start]: "2028-03-06",
        [finish]: "2028-03-13",
        [cover]: { name: "study.png", data },
      },
    });
  }
  const layout = {
    mode: "cards",
    title,
    details: [team],
    page: {
      position: "below",
      sections: [{ heading: "Project details", fields: [team], columns: 1 }],
    },
  };
  const save = (visual, status = 200) =>
    create(
      root + "/interfaces",
      {
        name: "Directory " + visual.kind,
        expected_version: 0,
        layout: { ...layout, visual },
      },
      status,
    );
  for (const visual of [
    { kind: "board", lane: title },
    { kind: "gallery", cover: lane },
    { kind: "calendar", date: hidden },
    { kind: "timeline", start, finish: start },
    { kind: "timeline", start, finish: hidden },
  ])
    await save(visual, 400);
  const grant = (options) =>
    request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id: table.id,
      ...options,
    });
  await grant({ view_id: view.id, level: 1 });
  const live = () => request(root + "/published", reader);
  const chart = {
    title: "Projects by stage",
    style: "columns",
    order: "original",
    metric: "records",
    showValues: true,
  };
  const panels = [
    { wide: false, config: { group_by: lane, chart } },
    {
      wide: false,
      config: {
        group_by: start,
        series: { period: "month", periods: 3 },
        chart: { ...chart, title: "Monthly starts" },
      },
    },
  ];
  const dashboard = (panels, expected_version = 1, status = 200) =>
    request(root + "/dashboard", reader, status, "POST", {
      panels,
      expected_version,
    });
  const charts = await dashboard(panels);
  const filters = [{ field: team, value: "North" }];
  const filtered = (items, status = 200) =>
    request(root, reader, status, "POST", items);
  assert.equal((await filtered(filters)).page.records.length, 1);
  assert.equal(
    (await filtered([...filters, { field: lane, value: "Active" }])).page
      .records.length,
    0,
  );
  await filtered([{ field: hidden, value: null }], 403);
  for (const [endpoint, body] of [
    ["/dashboard", { panels }],
    ["/summaries", { blocks: [{ kind: "count" }] }],
  ]) {
    await request(root + endpoint, reader, 403, "POST", {
      ...body,
      expected_version: 1,
      filters: [{ field: hidden, value: "private" }],
    });
  }
  await filtered([...filters, ...filters], 400);
  const linked = await request(root + "/dashboard", reader, 200, "POST", {
    panels,
    filters,
    expected_version: 1,
  });
  assert.deepEqual(
    linked[0].grouped.groups.map((g) => g.key),
    ["Planning"],
  );
  assert.equal(linked[1].grouped.groups.at(-1).records, 1);
  const figures = await request(root + "/summaries", reader, 200, "POST", {
    blocks: [{ kind: "count" }],
    filters,
    expected_version: 1,
  });
  assert.equal(figures[0].records, 1);
  assert.deepEqual(
    charts[0].grouped.groups.map((g) => g.records),
    [1, 1],
  );
  assert.deepEqual(
    charts[1].grouped.groups.map((g) => g.records),
    [0, 0, 2],
  );
  await dashboard(panels, 2, 409);
  await dashboard(Array(7).fill(panels[0]), 1, 400);
  await dashboard(
    [{ wide: true, config: { group_by: hidden, chart } }],
    1,
    403,
  );
  const dash = await create(
    root + "/interfaces",
    {
      name: "Overview",
      expected_version: 0,
      layout: { ...layout, panels, summaries: [{ kind: "count" }] },
    },
    200,
  );
  await create(
    root + "/interfaces/" + dash.id + "/publication",
    {
      expected_revision: 0,
      change: {
        action: "publish",
        version: 1,
        people: [viewer.id],
        groups: [],
      },
    },
    200,
  );
  const releasedDashboard = async () =>
    (await live()).find((x) => x.id === dash.id);
  const publication = { id: dash.id, version: 1 };
  const publishedQuery = { expected_version: 1, panels, filters, publication };
  const blocks = [{ kind: "count" }];
  const download = (status = 200, dashboard = publishedQuery) =>
    request(root + "/dashboard/export", reader, status, "POST", {
      dashboard,
      blocks,
    });
  const output = await download();
  assert.equal(output.summaries[0].value, "1");
  assert.equal(output.charts[0].grouped.groups[0].key, "Planning");
  assert.equal(output.freshness.mirrored, false);
  assert.ok(Date.parse(output.freshness.checked_at));
  // Even the layout author needs audience membership for a published read.
  await request(root + "/dashboard/export", owner, 403, "POST", {
    dashboard: publishedQuery,
    blocks,
  });
  await request(root + "/dashboard/export", reader, 409, "POST", {
    dashboard: publishedQuery,
    blocks: [],
  });
  await download(409, { ...publishedQuery, panels: panels.slice(0, 1) });
  await download(409, {
    ...publishedQuery,
    publication: { id: dash.id, version: 2 },
  });
  const publishedPage =
    root + "?publication=" + dash.id + "&publication_version=1";
  assert.equal((await request(publishedPage, reader)).page.records.length, 2);
  const drillPage =
    publishedPage +
    "&group_by=" +
    lane +
    "&drill=" +
    output.charts[0].grouped.groups[0].drill;
  assert.equal(
    (await request(drillPage, reader, 200, "POST", filters)).page.records
      .length,
    1,
  );
  await request(root + "/dashboard", reader, 200, "POST", publishedQuery);
  const summaryQuery = { publication, expected_version: 1, filters, blocks };
  await request(root + "/summaries", reader, 200, "POST", summaryQuery);
  assert.equal(
    (await releasedDashboard()).layout.panels[0].config.chart.title,
    chart.title,
  );
  await grant({ field_id: lane, level: 0 });
  await dashboard(panels, 1, 403);
  await download(403);
  assert.equal(await releasedDashboard(), undefined);
  await grant({ field_id: lane, level: null });
  assert.equal((await releasedDashboard()).layout.panels.length, 2);
  await create(
    root + "/interfaces/" + dash.id + "/publication",
    {
      expected_revision: 1,
      change: { action: "unpublish" },
    },
    200,
  );
  await download(403);
  await request(root + "/dashboard", reader, 403, "POST", publishedQuery);
  await request(root + "/summaries", reader, 403, "POST", summaryQuery);
  await request(publishedPage, reader, 403);
  await request(publishedPage, reader, 403, "POST", filters);
  await request(drillPage, reader, 403, "POST", filters);
  await request(root, reader, 200);
  await request(root + "/reports", owner, 200, "PUT", {
    request_id: crypto.randomUUID(),
    expected_version: 0,
    change: {
      operation: "save",
      name: "Project stages",
      shared: false,
      config: panels[0].config,
    },
  });
  for (const visual of [
    { kind: "board", lane },
    { kind: "calendar", date: start },
    { kind: "timeline", start, finish },
    { kind: "gallery", cover },
  ]) {
    const draft = await save(visual);
    const pub = root + "/interfaces/" + draft.id + "/publication";
    assert(!(await live()).some((i) => i.id === draft.id));
    await create(
      pub,
      {
        expected_revision: 0,
        change: {
          action: "publish",
          version: 1,
          people: [viewer.id],
          groups: [],
        },
      },
      200,
    );
    assert.deepEqual(
      (await live()).find((i) => i.id === draft.id).layout.visual,
      visual,
    );
    const field_id =
      visual.lane ?? visual.finish ?? visual.date ?? visual.cover;
    await grant({ field_id, level: 0 });
    assert(!(await live()).some((i) => i.id === draft.id));
    await grant({ field_id, level: null });
    assert.deepEqual(
      (await live()).find((i) => i.id === draft.id).layout.visual,
      visual,
    );
    if (visual.kind === "board") {
      const second = { kind: "calendar", date: start };
      await create(
        root + "/interfaces",
        {
          id: draft.id,
          expected_version: 1,
          name: "Directory board",
          layout: { ...layout, visual: second },
        },
        200,
      );
      const released = async () =>
        (await live()).find((i) => i.id === draft.id).layout.visual;
      assert.deepEqual(await released(), visual);
      await create(
        pub,
        {
          expected_revision: 1,
          change: {
            action: "publish",
            version: 2,
            people: [viewer.id],
            groups: [],
          },
        },
        200,
      );
      assert.deepEqual(await released(), second);
      await create(
        pub,
        { expected_revision: 2, change: { action: "rollback", version: 1 } },
        200,
      );
      assert.deepEqual(await released(), visual);
    }
  }
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Interfaces").click();
  await page
    .getByRole("combobox", { name: "Source view", exact: true })
    .selectOption(view.id);
  await button("Customize").click();
  const chartSource = page.getByRole("combobox", { name: "Chart source" });
  await chartSource.selectOption({ label: "Project stages · Private" });
  await button("Add chart").click();
  await chartSource.selectOption("field-" + team);
  await button("Add chart").click();
  const grid = page.getByRole("region", { name: "Dashboard charts" });
  await expect(grid.locator("figure")).toHaveCount(2);
  await expect(grid.locator("figure").first()).toContainText(
    "Projects by stage",
  );
  await button("Move chart 2 up").click();
  await expect(grid.locator("figure").first()).toContainText("Records by Team");
  await page.getByLabel("Full width chart 1").check();
  await expect(grid.locator(".dashboard-tile").first()).toHaveAttribute(
    "data-wide",
    "true",
  );
  await grid.getByRole("button", { name: "Planning", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Contributing records" }),
  ).toContainText("Community garden");
  await button("Back to report").click();
  await button("Filter by chart").click();
  await grid.getByRole("button", { name: "North", exact: true }).click();
  await expect(button("Reset filters")).toBeVisible();
  await expect(grid).toContainText("Planning");
  await expect(grid).not.toContainText("Active");
  const file = page.waitForEvent("download");
  await button("Export dashboard CSV").click();
  const stream = await (await file).createReadStream();
  let csv = "";
  for await (const chunk of stream) csv += chunk.toString();
  assert(
    csv.includes("Planning") && csv.includes("North") && !csv.includes("South"),
  );
  assert(!csv.includes("Community garden"));
  await expect(page.locator(".pb-collection")).toContainText(
    "Community garden",
  );
  await expect(page.locator(".pb-collection")).not.toContainText(
    "Reading room",
  );
  await grid.getByRole("button", { name: "Planning", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Contributing records" }),
  ).toContainText("Community garden");
  await button("Back to report").click();
  await page.getByLabel("Filter dashboard by").selectOption(lane);
  await page.getByLabel("Filter value", { exact: true }).selectOption("Active");
  await button("Apply filter").click();
  await expect(
    page.getByRole("button", { name: /Remove Stage/ }),
  ).toBeVisible();
  await expect(grid.getByRole("button")).toHaveCount(0);
  await button("Reset filters").click();
  await expect(grid).toContainText("Active");
  await button("Add record details").click();
  await button("Board").click();
  await expect(page.locator(".view-board")).toContainText("Community garden");
  await expect(page.locator('[draggable="true"].board-card')).toHaveCount(0);
  await button("Open Reading room").click();
  await expect(page.locator(".pb-detail")).toContainText("South");
  await button("Calendar").click();
  await page.getByLabel("Go to date").fill("2028-03-06");
  await expect(page.locator(".pb-collection")).toContainText("Reading room");
  await expect(page.locator(".cal-create")).toHaveCount(0);
  await button("Timeline").click();
  await page.locator(".timeline").getByLabel("Go to date").fill("2028-03-06");
  await expect(page.locator(".tl-row")).toHaveCount(2);
  await button("Gallery").click();
  await expect(page.locator(".gallery-card canvas")).toHaveCount(2);
  await button("Done").click();
  await page.locator(".gallery-card").last().click();
  await expect(button("Edit record")).toBeVisible();
  await expect(page.locator(".pb-detail")).toContainText("South");
  console.log(
    "Visual fields, publication audience, revoked axes, board, calendar, timeline, gallery and selected record actions passed.",
  );
}
