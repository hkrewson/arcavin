import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
export async function viewChecks({
  request,
  owner,
  e,
  limited,
  views,
  url,
  t,
  qty,
  hours,
  group,
  change,
  endpoint,
  person,
  rule,
}) {
  const cmd = (data) => ({ request_id: randomUUID(), ...data });
  const layout = {
    filters: [{ field: qty, op: "eq", value: "10.00" }],
    sorts: [{ field: hours, descending: true }],
    hidden: [qty],
  };
  const initial = await request(url, owner);
  const save = cmd({
    id: url.split("/").at(-1),
    table_id: t.id,
    expected_version: initial.version,
    name: "Counts",
    layout,
  });
  await request(views, e, 403, "POST", save);
  await request(views, owner, 200, "POST", save);
  await request(
    views,
    owner,
    409,
    "POST",
    cmd({ ...save, request_id: randomUUID() }),
  );
  const personal = views.slice(0,-6) + "/grid-layouts/view/" + save.id;
  const current = await request(personal, e);
  assert.deepEqual(current.columns, []);
  await request(personal, e, 400, "PUT", cmd({
    expected_version: current.version,
    columns: [{field_id:qty, width:220, pinned:true}],
  }));
  const start = await request(url, e);
  const find = (query, field_id, status = 200) =>
    request(views.slice(0, -6) + "/search", e, status, "POST", {
      view_id: save.id,
      version: start.version,
      field_id,
      query,
    });
  assert.deepEqual((await find("3", hours)).hits, []);
  await find("10", qty, 403);
  assert.equal(start.page.records.length, 0);
  assert.equal(start.defaults[qty], "10");
  const create = (values) => cmd({ expected_version: start.version, values });
  await request(url + "/records", limited.token, 403, "POST", create({}));
  await request(
    endpoint,
    e,
    404,
    "PATCH",
    cmd({ expected_revision: 3, values: { [qty]: "10" } }),
  );
  await request(url + "/records", e, 400, "POST", create({ [qty]: "4" }));
  const body = create({});
  const row = await request(url + "/records", e, 201, "POST", body);
  assert.equal(row.values[qty], "10");
  assert.deepEqual(await request(url + "/records", e, 201, "POST", body), row);
  await rule(0, { field_id: qty }, person);
  await request(url, e, 403);
  await request(url + "/records", e, 403, "POST", body);
  await rule(null, { field_id: qty }, person);
  const values = [null, "2", "100", "15", "2"];
  for (const n of values)
    await request(url + "/records", owner, 201, "POST", create({ [hours]: n }));
  const seen = new Set(),
    ordered = [];
  let after;
  do {
    const result = await request(
      url + "?limit=2" + (after ? "&after=" + after : ""),
      owner,
    );
    for (const record of result.page.records) {
      assert(!seen.has(record.id));
      seen.add(record.id);
      ordered.push(record.values[hours]);
    }
    after = result.page.next_cursor;
  } while (after);
  assert.deepEqual(ordered, ["100", "15", "2", "2", null, null]);
  assert.deepEqual(
    (await find("1", hours)).hits.map((h) => h.excerpt),
    ["100", "15"],
  );
  const patch = (values, id=row.id) => cmd({
    expected_version:start.version, table_version:start.table_version,
    rows:[{ id,expected_revision:row.revision,values }]
  });
  const editBatch = (input,status,token=owner) =>
    request(url+"/records/batch",token,status,"POST",input);
  await editBatch(patch({[qty]:"10"}),403);
  await editBatch(patch({[hours]:"2"}),403,e);
  await editBatch(patch({[hours]:"2"},endpoint.split("/").at(-1)),404);
  await editBatch({...patch({[hours]:"2"}),expected_version:0},409);
  await editBatch({...patch({[hours]:"2"}),table_version:0},409);
  const successful=patch({[hours]:null});
  assert.deepEqual((await editBatch(successful,200)).ids,[row.id]);
  await editBatch(successful,200);
  const totals = (blocks, status = 200, version = start.version) =>
    request(url + "/summaries", e, status, "POST", {
      expected_version: version,
      blocks,
    });
  const metrics = await totals([
    { kind: "count" },
    ...["sum", "average", "minimum", "maximum"].map((kind) => ({
      kind,
      field: hours,
    })),
  ]);
  assert.deepEqual(
    metrics.map((m) => m.value),
    ["6", "119", "29.75", "2", "100"],
  );
  assert.equal(metrics[1].included, 4);
  await totals([{ kind: "sum", field: qty }], 400);
  await totals([{ kind: "count" }], 409, start.version - 1);
  await totals(Array(9).fill({ kind: "count" }), 400);
  const all = await request(
    views,
    owner,
    200,
    "POST",
    cmd({
      table_id: t.id,
      name: "Formula summaries",
      expected_version: 0,
      layout: { filters: layout.filters },
    }),
  );
  const allUrl = views + "/" + all.id;
  const double = t.fields.find((f) => f.name === "Double").id;
  const inputs = {
    expected_version: 1,
    blocks: [{ kind: "sum", field: double }],
  };
  const result = await request(
    allUrl + "/summaries",
    owner,
    200,
    "POST",
    inputs,
  );
  assert.equal(result[0].value, "240");
  assert.equal(result[0].records, 6);
  await request(allUrl + "/summaries", e, 404, "POST", inputs);
  await change({ operation: "remove_view", id: all.id });
  const configure = (layout, status = 200) =>
    request(views, owner, status, "POST", {
      ...save,
      request_id: randomUUID(),
      expected_version: start.version,
      layout,
    });
  await configure({ filters: [{ field: randomUUID(), op: "empty" }] }, 400);
  await configure(
    { filters: [...layout.filters, { field: qty, op: "eq", value: "1" }] },
    400,
  );
  await configure({
    group: hours,
    filters: [
      { field: qty, op: "gte", value: "10" },
      { field: hours, op: "filled" },
    ],
  });
  const grouped = await request(url, owner);
  assert.deepEqual(
    grouped.page.records.map((r) => r.values[hours]),
    ["2", "2", "15", "100"],
  );
  assert.deepEqual(grouped.defaults, {});
  await request(url + "/records", owner, 409, "POST", create({}));
  await request(
    url + "/records",
    owner,
    400,
    "POST",
    cmd({ expected_version: grouped.version, values: { [qty]: "11" } }),
  );
  console.log(
    "Saved layouts, filter defaults, conflicts, projected access and ordered pages passed.",
  );
}
