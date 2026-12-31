import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

export async function checkTimeline({
  page,
  path,
  create,
  request,
  owner,
  reader,
  viewer,
}) {
  let table = await create(path + "/tables", { name: "Timeline projects" });
  const url = path + "/tables/" + table.id;
  for (const [name, kind] of [
    ["Project", "text"],
    ["Start", "date"],
    ["End", "date"],
    ["Team", "text"],
    ["Visible", "checkbox"],
    ["Previous", "uuid"],
  ]) {
    table = await create(url + "/fields", {
      name,
      kind,
      options: [],
      expected_version: table.version,
    });
  }
  const [name, start, end, group, active, previous] = table.fields.map(
    (f) => f.id,
  );
  const view = await create(
    path + "/views",
    {
      name: "Schedule",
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
  const item = (label, a, b, team = "North", visible = true) => ({
    [name]: label,
    [start]: a,
    [end]: b,
    [group]: team,
    [active]: visible,
  });
  const a = "2028-02-28",
    b = "2028-03-05",
    leap = "2028-02-29";
  const rows = [
    item("Earlier", "2028-02-01", "2028-02-27"),
    item("Later", "2028-03-06", "2028-03-08"),
    item("Left boundary", "2028-02-01", a),
    item("Right boundary", b, "2028-04-01"),
    item("Across both", "2028-02-01", "2028-04-01"),
    item("Leap day", leap, leap),
    item("Missing start", null, a),
    item("Missing end", a, null),
    item("Neither", null, null),
    item("Backwards", b, a),
    item("Filtered", a, b, "West", false),
    ...Array.from({ length: 48 }, (_, i) => item("Work " + i, a, b, "South")),
  ];
  await request(url + "/records/batch", owner, 200, "POST", {
    request_id: randomUUID(),
    expected_version: table.version,
    change: { operation: "create", rows },
  });
  const root = path + "/views/" + view.id;
  const query =
    root +
    "?timeline=" +
    start +
    "&finish=" +
    end +
    "&timeline_group=" +
    group +
    "&start=" +
    a +
    "&days=7";
  const first = await request(query, owner);
  assert.deepEqual(first.timeline, {
    matches: 52,
    missing: 3,
    reversed: 1,
    page: 0,
    size: 50,
  });
  const single = await request(query.replace("&finish=" + end, ""), owner);
  assert.deepEqual(single.timeline, {
    matches: 52,
    missing: 2,
    reversed: 0,
    page: 0,
    size: 50,
  });
  const empty = await request(query.replace(a, "2030-03-04"), owner);
  assert.equal(empty.timeline.matches, 0);
  assert.equal(empty.timeline.missing, 3);
  assert.deepEqual(empty.page.records, []);
  const last = await request(query + "&timeline_page=100", owner);
  assert.equal(last.timeline.page, 1);
  const all = [...first.page.records, ...last.page.records];
  assert.equal(new Set(all.map((r) => r.id)).size, 52);
  assert.deepEqual(
    all.slice(0, 4).map((r) => r.values[name]),
    ["Across both", "Leap day", "Left boundary", "Right boundary"],
  );
  const problems = await request(query + "&issues=true", owner);
  assert.equal(problems.page.records.length, 4);
  await request(query.replace(end, start), owner, 400);
  await request(query.replace("days=7", "days=700"), owner, 400);
  await request(query.replace(group, active), owner, 403);
  await request(query.replace(end, name), owner, 400);
  await request(query + "&board=" + active, owner, 400);
  await request(path + "/acl", owner, 204, "POST", {
    operation: "rule",
    principal_id: viewer.id,
    table_id: table.id,
    view_id: view.id,
    level: 1,
  });
  await request(query, reader);
  for (const field_id of [group, end, start]) {
    await request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id: table.id,
      field_id,
      level: 0,
    });
    await request(query, reader, 403);
    await request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id: table.id,
      field_id,
      level: null,
    });
  }
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Refresh").click();
  await page.getByLabel("Saved view", { exact: true }).selectOption(view.id);
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Timeline").click();
  await page.getByLabel("Go to date").fill(leap);
  await page
    .getByRole("combobox", { name: "Zoom", exact: true })
    .selectOption("7");
  await page
    .getByRole("combobox", { name: "Group by", exact: true })
    .selectOption(group);
  await expect(button("In range · 52")).toBeVisible();
  await expect(page.locator(".tl-group")).toHaveText(["North", "South"]);
  await expect(page.locator(".tl-point")).toHaveCount(1);
  await page.getByRole("button", { name: /^Leap day ·/ }).click();
  await expect(page.locator(".record-drawer")).toBeVisible();
  await page.keyboard.press("Escape");
  await button("Next page").click();
  await expect(page.locator(".tl-row")).toHaveCount(2);
  await button("Check dates · 4").click();
  await expect(page.locator(".tl-problem")).toHaveText([
    "End before start",
    "Missing end",
    "Missing start",
    "No date",
  ]);
  await button("In range · 52").click();
  await page.getByLabel("End field").selectOption("");
  await expect(page.locator(".tl-point")).toHaveCount(50);
  await expect(page.locator(".tl-bar")).toHaveCount(0);
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Grid").click();
  await expect(page.getByText("58 on this page")).toBeVisible();
  const occurrence = (label) =>
    create(
      path + "/occurrences",
      { table_id: table.id, name: label, x: 0, y: 0 },
      200,
    );
  const parent = await occurrence("Earlier task"),
    child = await occurrence("Later task");
  const latest = await request(url, owner);
  const rel = await create(
    path + "/relationships",
    {
      name: "Project sequence",
      kind: "platform",
      parent_occurrence: parent.id,
      child_occurrence: child.id,
      child_field: null,
      expected_parent_version: latest.version,
      expected_child_version: latest.version,
    },
    200,
  );
  const records = (await request(url + "/records", owner)).records;
  const key = (title) => records.find((r) => r.values[name] === title).id;
  const link = (a, b) =>
    create(
      path + "/relationships/" + rel.id + "/links",
      { parent_record: key(a), child_record: key(b) },
      200,
    );
  await link("Earlier", "Leap day");
  await link("Leap day", "Later");
  await link("Later", "Earlier");
  await link("Left boundary", "Right boundary");
  await link("Right boundary", "Missing end");
  await link("Filtered", "Work 0");
  await link("Across both", all[51].values[name]);
  const reportUrl = query + "&parent_relationship=" + rel.id + "&group_by=" + name;
  const report = (await request(reportUrl, owner)).grouped;
  assert(!report.groups.some(g => g.key === "Filtered" || g.parent_record === key("Filtered")));
  assert(report.groups.some(g => g.key === "Earlier" && g.records === 1));
  await request(reportUrl, reader, 403);
  const dep = query + "&dependency=" + rel.id;
  const graph = (await request(dep, owner)).timeline.dependencies;
  assert.equal(graph.links.length, 6);
  assert(!JSON.stringify(graph).includes("Filtered"));
  assert.equal((await request(query, reader)).timeline.dependencies, undefined);
  await request(dep, reader, 403);
  const grant = (options) =>
    request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id: table.id,
      ...options,
    });
  await grant({ level: 1 });
  assert.equal(
    (await request(dep, reader)).timeline.dependencies.links.length,
    6,
  );
  await grant({ field_id: name, level: 0 });
  await request(dep, reader, 403);
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Timeline").click();
  await page.getByLabel("End field").selectOption(end);
  await page
    .getByRole("combobox", { name: "Dependency", exact: true })
    .selectOption(rel.id);
  await expect(button("Circular links · 3")).toBeVisible();
  await expect(button("Conflicts · 2")).toBeVisible();
  await button("Unchecked dates · 1").click();
  await expect(page.locator(".dep-selected")).toContainText("Missing end");
  await page.locator(".dep-side button").first().click();
  await expect(page.locator(".dep-selected")).toContainText("Right boundary");
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Grid").click();
  const version = (await request(url, owner)).version;
  const native = await create(
    path + "/relationships",
    {
      name: "Native sequence",
      kind: "native",
      parent_occurrence: parent.id,
      child_occurrence: child.id,
      child_field: previous,
      expected_parent_version: version,
      expected_child_version: version,
    },
    200,
  );
  await create(url + "/records", {
    values: { ...item("New task", a, b), [previous]: key("Earlier") },
  });
  const nativeQuery = query + "&dependency=" + native.id;
  await grant({ field_id: name, level: null });
  const nativeGraph = (await request(nativeQuery, reader)).timeline
    .dependencies;
  assert.equal(nativeGraph.links.length, 1);
  assert.equal(nativeGraph.links[0].parent.id, key("Earlier"));
  await grant({ field_id: previous, level: 0 });
  await request(nativeQuery, reader, 403);
  assert.deepEqual(
    (await request(query, reader)).timeline.dependencies.choices.map(
      (c) => c.id,
    ),
    [rel.id],
  );
  console.log(
    "Dependency tracing, cycles, conflicts, filters and access passed.",
  );
  console.log(
    "Timeline overlap, leap milestones, paging, grouping, exceptions, view filters, revoked permissions and drawer passed.",
  );
}
