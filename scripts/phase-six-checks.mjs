import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function phaseSixChecks({
  request,
  owner,
  path,
  sql,
  viewer,
  reader,
}) {
  const post = (url, body, status = 200) =>
    request(url, owner, status, "POST", { ...body, request_id: randomUUID() });
  let table = await post(path + "/tables", { name: "Work programme" }, 201);
  const url = path + "/tables/" + table.id;
  for (const [name, kind] of [
    ["Project", "text"],
    ["Lane", "checkbox"],
    ["Day", "date"],
    ["Amount", "decimal"],
    ["Active", "checkbox"],
  ]) {
    table = await post(
      url + "/fields",
      { name, kind, expected_version: table.version },
      201,
    );
  }
  const ids = table.fields.map((f) => f.id);
  const [title, lane, date, amount, active] = ids;
  const view = await post(path + "/views", {
    name: "Active projects",
    table_id: table.id,
    expected_version: 0,
    layout: {
      hidden: [active],
      filters: [{ field: active, op: "eq", value: "true" }],
      sorts: [{ field: amount, descending: false }],
    },
  });
  const root = path + "/views/" + view.id;
  // Seed only the disposable workspace. Every read and subsequent edit uses the API.
  sql(`INSERT INTO workspace.t_${table.id.replaceAll("-", "")}(id,${ids.map((id) => "f_" + id.replaceAll("-", "")).join(",")})
 SELECT lpad(n::text,32,'0')::uuid,'Task '||n,n%2=0,DATE '2028-03-06',n,n<=10001 FROM generate_series(1,10002) n`);
  const seriesPath =
    root + "?group_by=" + date + "&measure=" + amount + "&periods=3";
  const series = async (period, extra = "") =>
    (await request(seriesPath + "&period=" + period + extra, owner)).grouped
      .groups;
  assert.deepEqual(
    (await series("month")).map((g) => [g.key, g.records, g.values?.sum]),
    [
      ["2028-01-01", 0, undefined],
      ["2028-02-01", 0, undefined],
      ["2028-03-01", 10001, "50015001"],
    ],
  );
  assert.equal((await series("week"))[2].key, "2028-03-06");
  assert.equal((await series("quarter"))[1].key, "2027-10-01");
  assert.equal((await series("year"))[0].key, "2026-01-01");
  for (const zone of ["Pacific/Kiritimati", "America/Chicago", "UTC"]) {
    const today = sql("SELECT (now() AT TIME ZONE '" + zone + "')::date");
    assert.equal(
      (await series("day", "&time_zone=" + encodeURIComponent(zone)))[2].key,
      today,
    );
  }
  await request(
    seriesPath + "&period=day&time_zone=Invalid/Nowhere",
    owner,
    400,
  );
  await request(seriesPath + "&period=hour", owner, 400);
  await request(seriesPath, owner, 400);
  await request(
    seriesPath.replace("periods=3", "periods=101") + "&period=day",
    owner,
    400,
  );
  await request(seriesPath.replace(date, lane) + "&period=day", owner, 400);
  await request(seriesPath.replace(date, active) + "&period=day", owner, 403);
  const board = root + "?board=" + lane + "&pages=250,249,0&summaries=true";
  const period = "&start=2028-03-06&days=7";
  const report = await request(
    board + "&group_by=" + lane + "&measure=" + amount,
    owner,
  );
  assert.deepEqual(
    report.grouped.groups.map((g) => [
      g.key,
      g.records,
      g.values.sum,
      g.values.average,
      g.range,
    ]),
    [
      ["false", 5001, "25010001", "5001", "10000"],
      ["true", 5000, "25005000", "5001", "9998"],
    ],
  );
  const drilled =
    root +
    "?group_by=" +
    lane +
    "&measure=" +
    amount +
    "&limit=2&drill=" +
    report.grouped.groups[0].drill;
  const detail = await request(drilled, owner);
  assert.equal(detail.can_create, false);
  assert.deepEqual(detail.defaults, {});
  assert(!detail.fields.some((f) => f.id === active));
  const first = detail.page;
  assert.deepEqual(
    first.records.map((r) => r.values[title]),
    ["Task 1", "Task 3"],
  );
  assert(!Object.hasOwn(first.records[0].values, active));
  assert.deepEqual(
    (
      await request(drilled + "&after=" + first.next_cursor, owner)
    ).page.records.map((r) => r.values[title]),
    ["Task 5", "Task 7"],
  );
  await request(root + "?group_by=" + lane + "&drill=unknown", owner, 409);
  await request(root + "?drill_field=" + active + "&drill=filled", owner, 403);
  await request(root + "?drill=empty", owner, 400);
  const checked = (
    await request(
      root + "?drill_field=" + lane + "&drill=checked&limit=1",
      owner,
    )
  ).page;
  assert.equal(checked.records[0].values[title], "Task 2");
  const slice = await request(board, owner);
  assert.deepEqual(slice.board.counts, [5001, 5000, 0]);
  assert.deepEqual(slice.board.pages, [250, 249, 0]);
  assert.equal(slice.page.records.length, 21);
  assert.equal(slice.summaries.records, 10001);
  assert.equal(
    slice.summaries.fields.find((f) => f.field === amount).sum,
    "50015001",
  );
  assert(!slice.summaries.fields.some((f) => f.field === active));
  const cal = await request(
    root + "?calendar=" + date + period + "&day=0&agenda=400",
    owner,
  );
  assert.equal(cal.calendar.counts[0], 10001);
  assert.equal(cal.calendar.agenda, 400);
  const timeline = await request(
    root + "?timeline=" + date + period + "&timeline_page=200",
    owner,
  );
  assert.equal(timeline.timeline.matches, 10001);
  assert.equal(timeline.page.records.length, 1);
  const row = timeline.page.records[0];
  assert.equal(row.values[title], "Task 10001");
  assert(cal.page.records.some((r) => r.id === row.id));
  assert(slice.page.records.some((r) => r.id === row.id));
  const grant = (options) =>
    request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id: table.id,
      ...options,
    });
  await grant({ view_id: view.id, level: 1 });
  const writeReport = (change) =>
    request(root + "/reports", reader, 200, "PUT", {
      request_id: randomUUID(),
      expected_version: 0,
      change,
    });
  await writeReport({
    operation: "save",
    name: "Weekly totals",
    shared: false,
    config: {
      group_by: date,
      measure: amount,
      series: { period: "week", periods: 6, time_zone: "America/Chicago" },
    },
  });
  const library = async () =>
    (await request(root + "?summaries=true", reader)).reports;
  const saved = (await library()).items[0];
  await writeReport({ operation: "prefer", id: saved.id });
  const panels = [
    {
      wide: true,
      config: {
        group_by: lane,
        measure: amount,
        chart: {
          title: "Lane totals",
          metric: "sum",
          order: "high",
          style: "bars",
          showValues: true,
        },
      },
    },
  ];
  const visual = { kind: "board", lane };
  const draft = await post(root + "/interfaces", {
    name: "Schedule",
    expected_version: 0,
    layout: { mode: "cards", title, details: [date], visual, panels },
  });
  await post(root + "/interfaces/" + draft.id + "/publication", {
    expected_revision: 0,
    change: { action: "publish", version: 1, people: [viewer.id], groups: [] },
  });
  const dates = ["2028-03-07", "2028-03-08"];
  const exportDashboard = (dashboard, blocks, status = 200) =>
    request(root + "/dashboard/export", reader, status, "POST", {
      dashboard: { expected_version: 1, ...dashboard },
      blocks,
    });
  const countsBy = (field) => ({
    wide: false,
    config: {
      group_by: field,
      chart: { ...panels[0].config.chart, title: "Records", metric: "records" },
    },
  });
  // The chart cap must not restrict whole-view figures or the saved predicate.
  const large = await exportDashboard({ panels: [countsBy(amount)] }, [
    { kind: "count" },
    { kind: "sum", field: amount },
  ]);
  const ranked = large.charts[0].grouped;
  assert.equal(ranked.truncated, true);
  assert.deepEqual(
    ranked.groups.map((g) => [g.key, g.records]),
    Array.from({ length: 100 }, (_, i) => [String(i + 1), 1]),
  );
  assert.deepEqual(
    large.summaries.map((s) => s.value),
    ["10001", "50015001"],
  );
  const schedule = () =>
    exportDashboard({ panels: [countsBy(date)] }, [
      { kind: "bars", field: date },
    ]);
  function checkSnapshot(result) {
    const groups = result.charts[0].grouped.groups.map((g) => [
      g.key,
      g.records,
    ]);
    const bars = result.summaries[0].bars.map((b) => [b.label, b.count]);
    assert.deepEqual(groups, bars);
    assert.equal(result.summaries[0].records, 10001);
    return groups;
  }
  const before = checkSnapshot(await schedule());
  assert.deepEqual(before, [["2028-03-06", 10001]]);
  const [firstRead, edits, secondRead] = await Promise.all([
    schedule(),
    Promise.all(
      dates.map((value) =>
        post(
          url + "/records/batch",
          {
            expected_version: table.version,
            change: {
              operation: "patch",
              rows: [
                {
                  id: row.id,
                  expected_revision: row.revision,
                  values: { [date]: value },
                },
              ],
            },
          },
          [200, 409],
        ),
      ),
    ),
    schedule(),
  ]);
  assert.deepEqual(edits.map((e) => e.status).sort(), [200, 409]);
  const after = checkSnapshot(await schedule());
  assert.deepEqual(after, [
    ["2028-03-06", 10000],
    [dates[edits.findIndex((e) => e.status === 200)], 1],
  ]);
  for (const result of [firstRead, secondRead]) {
    const groups = checkSnapshot(result);
    assert.deepEqual(groups, groups.length === 1 ? before : after);
  }
  return async () => {
    const live = async () =>
      (await request(root + "/published", reader)).find(
        (i) => i.id === draft.id,
      );
    assert.deepEqual((await live()).layout.visual, visual);
    const persisted = (await live()).layout.panels;
    const publishedQuery = {
      panels: persisted,
      publication: { id: draft.id, version: 1 },
    };
    const publishedExport = await exportDashboard(publishedQuery, []);
    assert.deepEqual(
      publishedExport.charts[0].grouped.groups,
      report.grouped.groups,
    );
    assert.equal(persisted[0].config.chart.title, "Lane totals");
    const overview = await request(root + "/dashboard", reader, 200, "POST", {
      panels: persisted,
      expected_version: 1,
    });
    assert.deepEqual(overview[0].grouped.groups, report.grouped.groups);
    const linked = [{ field: lane, value: "true" }];
    const filtered = await request(root + "/dashboard", reader, 200, "POST", {
      panels,
      filters: linked,
      expected_version: 1,
    });
    assert.deepEqual(filtered[0].grouped.groups, [report.grouped.groups[1]]);
    const exact = (value) =>
      request(root, reader, 200, "POST", [...linked, { field: amount, value }]);
    assert.equal((await exact("10000.00")).page.records.length, 1);
    assert.equal((await exact("10002")).page.records.length, 0);
    const first = await request(root + "?limit=2", reader, 200, "POST", linked);
    const second = await request(
      root + "?limit=2&after=" + first.page.next_cursor,
      reader,
      200,
      "POST",
      linked,
    );
    assert.deepEqual(
      second.page.records.map((r) => String(r.values[amount])),
      ["6", "8"],
    );
    await grant({ field_id: amount, level: 0 });
    // Amount is also the saved sort key, so the view itself is unavailable.
    await request(root + "/published", reader, 403);
    await grant({ field_id: amount, level: null });
    assert.equal((await library()).preferred, saved.id);
    assert.deepEqual((await library()).items, [saved]);
    const restored = await request(board, reader);
    const winner = restored.page.records.find((r) => r.id === row.id);
    assert.equal(winner.revision, row.revision + 1);
    assert.equal(
      winner.values[date],
      dates[edits.findIndex((e) => e.status === 200)],
    );
    assert.deepEqual(restored.summaries, slice.summaries);
    // Add boundary cases only after checking the original large-view fixture.
    sql(`INSERT INTO workspace.t_${table.id.replaceAll("-", "")}(id,${ids.map((id) => "f_" + id.replaceAll("-", "")).join(",")})
      VALUES (gen_random_uuid(),'Leap',true,DATE '2032-02-29',0,true),
             (gen_random_uuid(),'Blank',true,DATE '2032-03-02',null,true),
             (gen_random_uuid(),'Excluded',true,DATE '2032-03-03',5,false),
             (gen_random_uuid(),'Undated',false,null,5,true)`);
    assert.deepEqual(
      (await series("day")).map((g) => [
        g.key,
        g.records,
        g.values?.sum ?? null,
      ]),
      [
        ["2032-02-29", 1, "0"],
        ["2032-03-01", 0, null],
        ["2032-03-02", 1, null],
      ],
    );
    const days = await series("day");
    const drillDay = (i) =>
      seriesPath + "&period=day&measured=true&drill=" + days[i].drill;
    assert(!days[1].drill);
    assert.equal(
      (await request(drillDay(0), reader)).page.records[0].values[title],
      "Leap",
    );
    assert.equal((await request(drillDay(2), reader)).page.records.length, 0);
    await grant({ field_id: date, level: 0 });
    await request(drillDay(0), reader, 403);
    await request(seriesPath + "&period=day", reader, 403);
    await grant({ field_id: lane, level: 0 });
    assert.equal(await live(), undefined);
    await exportDashboard(publishedQuery, [], 403);
    await request(board, reader, 403);
    console.log(
      "Dashboard export passed group limits, concurrent snapshots, restart and permission withdrawal.",
    );
    console.log(
      "Large filtered views, concurrent scheduling, restart, publication and revocation passed.",
    );
  };
}
