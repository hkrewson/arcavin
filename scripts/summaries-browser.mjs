import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

export async function checkSummaries({
  page,
  path,
  create,
  request,
  owner,
  reader,
  viewer,
}) {
  let table = await create(path + "/tables", { name: "Study budget" });
  const url = path + "/tables/" + table.id;
  for (const [name, kind] of [
    ["Study", "text"],
    ["Budget", "currency"],
    ["Units", "decimal"],
    ["Approved", "checkbox"],
    ["Published", "checkbox"],
    ["Score", "rating"],
    ["Share", "percent"],
    ["Deadline", "date"],
  ]) {
    table = await create(url + "/fields", {
      name,
      kind,
      options: kind === "currency" ? ["EUR"] : [],
      expected_version: table.version,
    });
  }
  const [title, cost, units, approved, visible, score, share, date] =
    table.fields.map((f) => f.id);
  const makeView = (name, value) =>
    create(
      path + "/views",
      {
        name,
        table_id: table.id,
        expected_version: 0,
        layout: {
          hidden: [visible],
          filters: [
            { field: visible, op: "eq", value: "true" },
            ...(value ? [{ field: title, op: "eq", value }] : []),
          ],
          sorts: [{ field: title, descending: false }],
        },
      },
      200,
    );
  const view = await makeView("Published budget"),
    empty = await makeView("Empty budget", "No matching study");
  const rows = Array.from({ length: 102 }, (_, i) => ({
    [title]: "Study " + String(i).padStart(3, "0"),
    [visible]: i !== 0,
    [cost]:
      i === 0
        ? "200"
        : i === 1
          ? "9007199254740993.12"
          : i === 101
            ? "-1.12"
            : null,
    [units]: i === 1 ? "0" : i === 101 ? "-3.25" : null,
    [approved]: i === 1 ? true : i === 101 ? false : null,
    [score]: i === 1 ? "5" : null,
    [share]: null,
    [date]: i === 1 ? "2028-02-29" : null,
  }));
  await request(url + "/records/batch", owner, 200, "POST", {
    request_id: randomUUID(),
    expected_version: table.version,
    change: { operation: "create", rows },
  });
  const root = path + "/views/" + view.id;
  const grant = (options) =>
    request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id: table.id,
      ...options,
    });
  await grant({ view_id: view.id, level: 1 });
  assert.equal((await request(root, reader)).summaries, undefined);
  const query = root + "?summaries=true";
  const first = await request(query, reader);
  const stats = first.summaries;
  const field = (id) => stats.fields.find((f) => f.field === id);
  assert.equal(stats.records, 101);
  assert.equal(field(visible), undefined);
  assert.equal(field(cost).sum, "9007199254740992");
  assert.equal(field(cost).average, "4503599627370496");
  assert.equal(field(cost).minimum, "-1.12");
  assert.equal(field(cost).maximum, "9007199254740993.12");
  assert.equal(field(units).filled, 2);
  assert.equal(field(units).average, "-1.625");
  assert.equal(field(approved).filled, 2);
  assert.equal(field(approved).checked, 1);
  assert.equal(field(score).sum, "5");
  assert.equal(field(share).sum, null);
  assert.equal(field(share).filled, 0);
  for (const params of [
    "&limit=1",
    "&after=" + first.page.next_cursor,
    "&board=" + approved,
    "&calendar=" + date + "&start=2030-01-07&days=7&day=0",
    "&timeline=" + date + "&start=2030-01-07&days=7",
  ]) {
    assert.deepEqual((await request(query + params, reader)).summaries, stats);
  }
  const zero = (
    await request(path + "/views/" + empty.id + "?summaries=true", owner)
  ).summaries;
  assert.equal(zero.records, 0);
  assert(zero.fields.every((f) => f.filled === 0 && f.sum === null));
  const grouped = async (key, measure, extra = "") =>
    (
      await request(
        root +
          "?group_by=" +
          key +
          (measure ? "&measure=" + measure : "") +
          extra,
        reader,
      )
    ).grouped;
  const combined = await grouped(share, cost, "&limit=1");
  assert.equal(combined.truncated, false);
  const mark = combined.groups[0].drill;
  assert.match(mark, /^[A-Za-z0-9_-]{43}$/);
  const measured =
    root +
    "?group_by=" +
    share +
    "&measure=" +
    cost +
    "&drill=" +
    mark +
    "&measured=true";
  assert.equal((await request(measured, reader)).page.records.length, 2);
  assert.deepEqual(combined.groups, [
    {
      key: null,
      records: 101,
      drill: mark,
      values: field(cost),
      range: "9007199254740994.24",
    },
  ]);
  assert.deepEqual(
    await grouped(share, cost, "&after=" + first.page.next_cursor),
    combined,
  );
  const flags = await grouped(approved, units);
  assert.deepEqual(
    flags.groups.map((g) => [g.key, g.records, g.values.sum, g.range]),
    [
      [null, 99, null, null],
      ["false", 1, "-3.25", "0"],
      ["true", 1, "0", "0"],
    ],
  );
  const many = await grouped(title);
  assert.equal(many.truncated, true);
  assert.equal(many.groups.length, 100);
  assert.equal(many.groups[0].key, "Study 001");
  assert.equal(many.groups[99].key, "Study 100");
  await request(root + "?measure=" + cost, reader, 400);
  await request(root + "?group_by=" + visible, owner, 403);
  await request(
    root + "?group_by=" + approved + "&measure=" + title,
    reader,
    400,
  );
  await grant({ field_id: cost, level: 0 });
  await request(measured, reader, 403);
  await request(root + "?group_by=" + cost, reader, 403);
  await request(
    root + "?group_by=" + approved + "&measure=" + cost,
    reader,
    403,
  );
  const restricted = await request(query, reader);
  assert(!restricted.summaries.fields.some((f) => f.field === cost));
  assert(!JSON.stringify(restricted).includes("9007199254740993"));
  await grant({ field_id: visible, level: 0 });
  await request(query, reader, 403);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Refresh").click();
  await page.getByLabel("Saved view", { exact: true }).selectOption(view.id);
  await button("Summaries").click();
  const totals = page.getByRole("region", { name: "View summaries" });
  await expect(totals).toContainText("101 matching records");
  await page.getByLabel("Summary field").selectOption(cost);
  await expect(totals.locator("dd")).toHaveText([
    "2",
    "99",
    "EUR 9007199254740992",
    "EUR 4503599627370496",
    "EUR -1.12",
    "EUR 9007199254740993.12",
  ]);
  await button("Next page").click();
  await expect(page.getByText("1 on this page")).toBeVisible();
  await expect(page.getByLabel("Summary field")).toHaveValue(cost);
  await expect(totals).toContainText("EUR 9007199254740992");
  await button("Grouped measures").click();
  await expect(totals).toContainText("100 largest groups");
  await page.getByLabel("Group records by").selectOption(share);
  await page.getByLabel("Numeric measure").selectOption(cost);
  const report = totals.getByRole("region", { name: "Grouped results" });
  await expect(report.locator("td")).toHaveText([
    "101",
    "2",
    "9007199254740992",
    "4503599627370496",
    "-1.12",
    "9007199254740993.12",
    "9007199254740994.24",
  ]);
  await button("Refresh").click();
  await expect(report).toContainText("9007199254740994.24");
  const contributors = page.getByRole("dialog", {
    name: "Contributing records",
  });
  await report.getByRole("button", { name: "2", exact: true }).click();
  await expect(contributors.locator("tbody tr")).toHaveCount(2);
  await button("Back to report").click();
  await button("Build chart").click();
  const preview = totals.getByRole("figure", { name: "Chart preview" });
  await page.getByLabel("Calculation").selectOption("range");
  await expect(preview).toContainText("9007199254740994.24 EUR");
  await page.getByLabel("Calculation").selectOption("sum");
  await page.getByLabel("Group records by").selectOption(approved);
  await expect(preview.locator("strong")).toHaveText([
    "9007199254740993.12 EUR",
    "-1.12 EUR",
    "—",
  ]);
  await page.getByLabel("Chart style").selectOption("donut");
  await expect(preview).toContainText("negative values");
  await page.getByLabel("Group records by").selectOption(title);
  await expect(preview).toContainText("every group");
  await button("Build chart").click();
  await button("Grouped measures").click();
  await button("Chart").click();
  const chart = totals.locator(".summary-chart");
  await expect(
    chart.locator("li").filter({ hasText: "Budget" }).locator("strong"),
  ).toHaveText("2");
  await expect(chart).not.toContainText("Published");
  await chart.getByLabel("Chart measure").selectOption(approved);
  await expect(chart.locator("strong")).toHaveText(["1", "1", "99"]);
  await chart.getByRole("button", { name: "Checked", exact: true }).click();
  await expect(contributors.locator("tbody tr")).toHaveCount(1);
  await button("Back to report").click();
  await button("Summaries").click();
  await expect(totals).toHaveCount(0);
  await page.getByLabel("Saved view", { exact: true }).selectOption(empty.id);
  await button("Summaries").click();
  await button("Chart").click();
  await expect(chart).toContainText("No matching records to chart.");
  await button("Grouped measures").click();
  await expect(totals).toContainText("No matching records to group.");
  console.log(
    "Grouped measures passed filtering, paging, precision, overflow, permissions and empty results.",
  );
  await button("Summaries").click();
  console.log(
    "Charts passed whole-view counts, checkbox states, hidden fields and empty results.",
  );
  console.log(
    "Full-view totals, precision, empty sets, view permissions, revocation, paging and visual displays passed.",
  );
}
