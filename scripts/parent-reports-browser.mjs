import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function checkParentReports({
  page,
  path,
  create,
  request,
  owner,
  reader,
  viewer,
}) {
  const table = async (name, fields) => {
    let t = await create(path + "/tables", { name });
    const url = path + "/tables/" + t.id;
    for (const [name, kind] of fields)
      t = await create(url + "/fields", {
        name,
        kind,
        expected_version: t.version,
        options: [],
      });
    const occ = await create(
      path + "/occurrences",
      { name, table_id: t.id, x: 0, y: 0 },
      200,
    );
    return { ...t, url, occ };
  };
  const series = await table("Book sets", [
    ["Title", "text"],
    ["Code", "text"],
  ]);
  const books = await table("Volumes", [
    ["Set", "uuid"],
    ["Pages", "decimal"],
    ["Included", "checkbox"],
  ]);
  const [title, code] = series.fields.map((f) => f.id);
  const [fk, amount, active] = books.fields.map((f) => f.id);
  const add = (t, values) => create(t.url + "/records", { values });
  const a = await add(series, { [title]: "Atlas", [code]: "West" });
  const b = await add(series, { [title]: "Atlas", [code]: "East" });
  const c = await add(series, { [code]: "North" });
  const children = [];
  for (const [parent, pages, included] of [
    [a, "2.75", true],
    [a, "-1.25", true],
    [b, "8", true],
    [c, "1", true],
    [null, "4", true],
    [b, "500", false],
  ]) {
    children.push(
      await add(books, {
        [fk]: parent?.id ?? null,
        [amount]: pages,
        [active]: included,
      }),
    );
  }
  const relationship = async (kind) =>
    create(
      path + "/relationships",
      {
        name: "Volume " + kind,
        kind,
        parent_occurrence: series.occ.id,
        child_occurrence: books.occ.id,
        child_field: kind === "native" ? fk : null,
        expected_parent_version: (await request(series.url, owner)).version,
        expected_child_version: (await request(books.url, owner)).version,
      },
      200,
    );
  const native = await relationship("native");
  const platform = await relationship("platform");
  for (const row of children.slice(0, 2))
    await create(
      path + "/relationships/" + platform.id + "/links",
      { parent_record: a.id, child_record: row.id },
      200,
    );
  const makeView = (name, hidden) =>
    create(
      path + "/views",
      {
        name,
        table_id: books.id,
        expected_version: 0,
        layout: {
          hidden,
          filters: [{ field: active, op: "eq", value: "true" }],
          sorts: [],
        },
      },
      200,
    );
  const view = await makeView("Selected volumes", [active]);
  const hidden = await makeView("Hidden key", [active, fk]);
  const root = path + "/views/" + view.id;
  const query = (edge, key = title) =>
    "?parent_relationship=" +
    edge.id +
    "&group_by=" +
    key +
    "&measure=" +
    amount;
  const result = await request(root + query(native) + "&limit=1", owner);
  assert.equal(result.grouped.groups.length, 4);
  const group = (id) =>
    result.grouped.groups.find((g) => g.parent_record === id);
  assert.equal(group(a.id).values.sum, "1.5");
  assert.equal(group(b.id).values.sum, "8");
  assert.equal(group(c.id).key, null);
  assert.equal(group(undefined).values.sum, "4");
  assert.equal(
    result.grouped.groups.reduce((n, g) => n + g.records, 0),
    5,
  );
  const drillParent = (id) =>
    root + query(native) + "&drill=" + group(id).drill;
  for (const [id, n] of [
    [a.id, 2],
    [b.id, 1],
    [c.id, 1],
    [undefined, 1],
  ]) {
    const records = (await request(drillParent(id), owner)).page.records;
    assert.equal(records.length, n);
    assert(records.every((r) => (r.values[fk] ?? undefined) === id));
  }
  const manual = await request(root + query(platform), owner);
  for (const row of manual.grouped.groups)
    assert.equal(
      (await request(root + query(platform) + "&drill=" + row.drill, owner))
        .page.records.length,
      row.records,
    );
  assert.equal(manual.grouped.groups.length, 2);
  assert.equal(manual.grouped.groups.find((g) => !g.parent_record).records, 3);
  await request(path + "/views/" + hidden.id + query(native), owner, 403);
  await request(root + query(native, amount), owner, 403);
  await request(root + "?parent_relationship=" + native.id, owner, 400);
  const grant = (t, options) =>
    request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id: t.id,
      ...options,
    });
  await grant(books, { view_id: view.id, level: 1 });
  await request(root + query(native), reader, 403);
  await grant(books, { level: 1 });
  await request(root + query(native), reader, 403);
  await grant(series, { level: 1 });
  await request(root + query(native), reader);
  const panel = {
    wide: true,
    config: {
      parent_relationship: native.id,
      group_by: title,
      measure: amount,
      chart: {
        title: "Pages",
        style: "bars",
        order: "high",
        metric: "sum",
        showValues: true,
      },
    },
  };
  const dashboard = (status) =>
    request(root + "/dashboard", reader, status, "POST", {
      expected_version: 1,
      panels: [panel],
    });
  assert.deepEqual(
    (await dashboard(200))[0].grouped.groups,
    result.grouped.groups,
  );
  const library = async (token) =>
    (await request(root + "?summaries=true", token)).reports;
  const write = (
    token,
    change,
    expected_version = 0,
    status = 200,
    request_id = crypto.randomUUID(),
  ) =>
    request(root + "/reports", token, status, "PUT", {
      request_id,
      expected_version,
      change,
    });
  const shared = {
    operation: "save",
    shared: true,
    name: "Series totals",
    config: {
      parent_relationship: native.id,
      group_by: title,
      measure: amount,
    },
  };
  await write(reader, shared, 0, 403);
  await write(owner, { ...shared, config: { group_by: active } }, 0, 400);
  await write(
    owner,
    { ...shared, config: { group_by: amount, measure: fk } },
    0,
    400,
  );
  const retry = crypto.randomUUID();
  await write(owner, shared, 0, 200, retry);
  await write(owner, shared, 0, 200, retry);
  await write(owner, shared, 0, 409);
  const [{ id }] = (await library(reader)).items;
  await write(reader, { ...shared, shared: false });
  assert.equal((await library(owner)).items.length, 1);
  await write(reader, { operation: "prefer", id });
  assert.equal((await library(reader)).preferred, id);
  assert.equal((await library(owner)).preferred, null);
  await write(reader, { operation: "prefer", id }, 0, 409);
  await write(owner, { ...shared, id }, 1);
  await write(owner, { ...shared, id }, 1, 409);
  await write(reader, { operation: "delete", id, shared: true }, 2, 403);
  await grant(series, { field_id: title, level: 0 });
  await request(drillParent(a.id), reader, 403);
  await dashboard(403);
  const denied = await library(reader);
  assert.equal(denied.preferred, null);
  assert.equal(denied.items.length, 1);
  assert.equal(denied.items[0].config, null);
  await write(
    reader,
    {
      ...shared,
      shared: false,
      id: denied.items[0].id,
      config: { group_by: amount },
    },
    1,
  );
  assert.equal((await library(reader)).items[0].config.group_by, amount);
  await write(owner, { operation: "delete", id, shared: true }, 2);
  await request(root + query(native), reader, 403);
  assert(
    !(await request(root + "?summaries=true", reader)).report_parents.some(
      (r) => r.fields.some((f) => f.id === title),
    ),
  );
  await request(root + query(native, code), reader);
  await grant(books, { field_id: fk, level: 0 });
  await request(root + query(native, code), reader, 403);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Refresh").click();
  await page.getByLabel("Saved view", { exact: true }).selectOption(view.id);
  await button("Summaries").click();
  await button("Grouped measures").click();
  await page.getByLabel("Group source").selectOption(native.id);
  await page.getByLabel("Numeric measure").selectOption(amount);
  const report = page.getByRole("region", { name: "Grouped results" });
  await expect(report.getByRole("rowheader", { name: /Atlas/ })).toHaveCount(2);
  await expect(report).toContainText("Unmatched");
  await expect(report).toContainText("Blank");
  await button("Build chart").click();
  const preview = page.getByRole("figure", { name: "Chart preview" });
  await expect(
    preview.getByRole("listitem").filter({ hasText: "Atlas" }),
  ).toHaveCount(2);
  await expect(preview.locator("strong")).toHaveText(["8", "4", "1.5", "1"]);
  const dialog = page.getByRole("dialog", { name: "Contributing records" });
  await preview.getByRole("button", { name: /Atlas/ }).first().click();
  await expect(dialog.locator("tbody tr")).toHaveCount(1);
  await expect(dialog).not.toContainText("500");
  await expect(dialog).not.toContainText("Included");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByLabel("Chart title").fill("Pages by set");
  await page.getByLabel("Chart style").selectOption("donut");
  await expect(preview.locator(".plot-ring")).toBeVisible();
  await page.getByLabel("Calculation").selectOption("average");
  await expect(preview).toContainText("additive sum");
  await page.getByLabel("Chart style").selectOption("columns");
  await expect(preview.locator("strong")).toHaveText(["8", "4", "1", "0.75"]);
  await page.getByLabel("Chart order").selectOption("low");
  await expect(preview.locator("strong").first()).toHaveText("0.75");
  await button("Refresh").click();
  await expect(preview).toContainText("Pages by set");
  await expect(page.getByLabel("Chart order")).toHaveValue("low");
  await page.getByLabel("Report name").fill("Average pages");
  await button("Save report").click();
  await button("Use as my default").click();
  await expect(button("Clear my default")).toBeVisible();
  await button("Summaries").click();
  await button("Summaries").click();
  await expect(preview).toContainText("Pages by set");
  await expect(page.getByLabel("Chart order")).toHaveValue("low");
  await expect(page.getByLabel("Calculation")).toHaveValue("average");
  await button("Clear my default").click();
  await expect(button("Use as my default")).toBeVisible();
  await button("Grouped measures").click();
  await page.getByLabel("Parent label").selectOption(code);
  await expect(report).toContainText("West");
  await button("Refresh").click();
  await expect(report).toContainText("North");
  await page.getByLabel("Numeric measure").selectOption("");
  await expect(report).not.toContainText("Average");
  await expect(report).toContainText("East");
  await button("Summaries").click();
  console.log(
    "Parent grouping passed duplicate labels, unmatched rows, native and platform links, numeric totals, filters, refresh and ACLs.",
  );
}
