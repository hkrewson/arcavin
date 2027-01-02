import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
export async function checkAccess({
  request,
  sql,
  owner,
  path,
  editor,
  viewer,
  edit,
  view,
  issue,
}) {
  const e = edit.token,
    v = view.token;
  const acl = path + "/acl",
    tables = path + "/tables",
    views = path + "/views";
  const change = (body, status = 204) =>
    request(acl, owner, status, "POST", body);
  await request(acl, e, 403);
  await request(acl, v, 403, "POST", { operation: "group", name: "Test" });
  await change({ operation: "group", name: "Operations" });
  await change({ operation: "group", name: "Restricted" });
  const [group, other] = (await request(acl, owner)).groups;
  const member = (id, g = group, include = true) =>
    change({ operation: "member", principal_id: id, group_id: g.id, include });
  await member(editor.id);
  await member(viewer.id);
  const cmd = (body) => ({ request_id: randomUUID(), ...body });
  let t = await request(tables, owner, 201, "POST", cmd({ name: "Supply" }));
  const table = tables + "/" + t.id;
  for (const name of ["Quantity", "Cost", "Hours"]) {
    t = await request(
      table + "/fields",
      owner,
      201,
      "POST",
      cmd({ name, kind: "decimal", expected_version: t.version }),
    );
  }
  for (const [name, expression] of [
    ["Total", "{Cost} * {Quantity}"],
    ["Double", "{Total} * 2"],
  ]) {
    t = await request(
      table + "/formulas",
      owner,
      200,
      "PUT",
      cmd({ name, expression, expected_version: t.version }),
    );
  }
  const [qty, cost, hours, total, double] = t.fields.map((f) => f.id);
  const rule = (
    level,
    resource = {},
    subject = { group_id: group.id },
    status = 204,
  ) =>
    change(
      { operation: "rule", level, table_id: t.id, ...resource, ...subject },
      status,
    );
  const person = { principal_id: editor.id },
    deny = { group_id: other.id };
  await rule(2);
  const privateInput = cmd({
    name:"My supply",table_id:t.id,expected_version:0,personal:true,
    display:"gallery",description:"Items for review",layout:{hidden:[],filters:[],sorts:[]}
  });
  const mineView=await request(views,v,200,"POST",privateInput);
  const privatePath=views+"/"+mineView.id;
  assert.equal(mineView.personal,true);
  assert.equal(mineView.display,"gallery");
  assert.equal((await request(views,v))[0].description,"Items for review");
  await request(privatePath,v);
  for(const other of [owner,e]){
    assert.equal((await request(views,other)).length,0);
    await request(privatePath,other,404);
  }
  await request(views,v,403,"POST",{...privateInput,request_id:randomUUID(),personal:false});
  await rule(0);
  await request(privatePath,v,404);
  assert.equal((await request(views,v)).length,0);
  await rule(2);
  const changeView={...privateInput,request_id:randomUUID(),id:mineView.id,expected_version:1,description:"Updated"};
  await request(views,v,200,"POST",changeView);
  await request(views,v,409,"POST",{...changeView,request_id:randomUUID()});
  const removal=cmd({table_id:t.id,personal:true,expected_version:2});
  await request(privatePath+"/delete",v,204,"POST",removal);
  await request(privatePath+"/delete",v,204,"POST",removal);
  await request(privatePath,v,404);
  assert.equal((await request(tables, e)).length, 1);
  assert.equal((await request(table + "/permissions", v)).write, false);
  const created = await request(
    table + "/records",
    owner,
    201,
    "POST",
    cmd({ values: { [cost]: "997", [qty]: "2", [hours]: "3" } }),
  );
  const record = table + "/records/" + created.id;
  const editRequest = cmd({ expected_revision: 1, values: { [qty]: "5" } });
  const result = await request(record, e, 200, "PATCH", editRequest);
  assert.equal(result.values[double], "9970");
  const layout = path + "/grid-layouts/table/" + t.id;
  const layoutColumn = (field_id, width = 184, pinned = false) => ({field_id,width,pinned});
  const prefs = (columns,expected_version=0)=>cmd({expected_version,columns});
  const mine=prefs([layoutColumn(cost,240,true),layoutColumn(qty)]);
  assert.equal(await request(layout,e,200,"PUT",mine),1);
  assert.equal(await request(layout,e,200,"PUT",mine),1);
  assert.deepEqual((await request(layout,e)).columns,mine.columns);
  assert.deepEqual((await request(layout,v)).columns,[]);
  assert.equal(await request(layout,v,200,"PUT",prefs([layoutColumn(qty)])),1);
  await request(layout,e,409,"PUT",prefs([]));
  for (const invalid of [[layoutColumn(qty,109)],[layoutColumn(qty),layoutColumn(qty)],[layoutColumn(cost),layoutColumn(qty,150,true)]])
    await request(layout,e,400,"PUT",prefs(invalid,1));
  const trace = record + "/formulas/" + double + "/trace";
  assert.equal((await request(trace, e)).formulas[0].value, "9970");
  const history = table + "/records/history";
  const [historyEntry] = await request(history,e);
  assert.equal(historyEntry.state,"available");
  assert.deepEqual(historyEntry.field_ids,[qty]);
  const undo = cmd({change_id:historyEntry.id});
  await request(history,owner,404,"POST",undo);
  await rule(0,{field_id:qty});
  await request(trace, e, 404);
  assert.deepEqual((await request(layout,e)).columns,[mine.columns[0]]);
  await request(layout,e,400,"PUT",prefs([layoutColumn(qty)],1));
  assert.equal(await request(layout,e,200,"PUT",prefs([],1)),2);
  assert.deepEqual(await request(layout,e),{version:2,columns:[]});
  assert.deepEqual(await request(history,e),[]);
  await request(history,e,403,"POST",undo);
  await rule(2,{field_id:qty});
  sql(
    `UPDATE metadata.calculation_jobs SET completed_generation=generation WHERE table_id='${t.id}';INSERT INTO metadata.calculated_records(table_id,record_id,generation,result) SELECT table_id,'${created.id}',generation,'${JSON.stringify(result)}' FROM metadata.calculation_jobs WHERE table_id='${t.id}'`,
  );
  await rule(0, { field_id: cost });
  await rule(1, { field_id: hours });
  const safe = (value) => {
    for (const secret of [cost, total, double, '"997"'])
      assert(
        !JSON.stringify(value).includes(secret),
        "restricted data escaped projection",
      );
  };
  const search = (body, status = 200, token = e) =>
    request(path + "/search", token, status, "POST", body);
  const needle = { table_id: t.id, version: t.version, query: "997" };
  assert.deepEqual((await search(needle)).hits, []);
  for (const field_id of [cost, total, double])
    await search({ ...needle, field_id }, 403);
  assert.equal(
    (await search(needle, 200, owner)).hits[0].record_id,
    created.id,
  );
  await search({ ...needle, query: " " }, 400);
  await search({ ...needle, version: t.version - 1 }, 409);
  safe(await request(table + "/records/export", e));
  for (const field of [cost, hours])
    await request(
      table + "/records/batch",
      e,
      403,
      "POST",
      cmd({
        expected_version: t.version,
        change: {
          operation: "update",
          targets: [{ id: created.id, expected_revision: 2 }],
          values: { [field]: "1" },
        },
      }),
    );
  await request(
    table + "/records/batch",
    e,
    403,
    "POST",
    cmd({
      expected_version: t.version,
      change: {
        operation: "delete",
        targets: [{ id: created.id, expected_revision: 2 }],
      },
    }),
  );
  for(const field of [cost,hours]) {
    await request(table+"/records/batch",e,403,"POST",cmd({
      expected_version:t.version,change:{operation:"patch",rows:[
        {id:created.id,expected_revision:2,values:{[field]:"9"}}
      ]}
    }));
  }
  safe(await request(table, e));
  safe(await request(record, e));
  safe(await request(table + "/records", e));
  safe(await request(record, e, 200, "PATCH", editRequest));
  assert.equal(
    (
      await request(table + "/formulas/preview", e, 200, "POST", {
        expression: "{Cost} * 2",
      })
    ).valid,
    false,
  );
  for (const field of [cost, hours]) {
    await request(
      record,
      e,
      403,
      "PATCH",
      cmd({ expected_revision: 2, values: { [field]: "4" } }),
    );
    await request(
      table + "/records",
      e,
      403,
      "POST",
      cmd({ values: { [field]: "4" } }),
    );
  }
  await request(record, e, 403, "DELETE", cmd({ expected_revision: 2 }));
  // An old receipt must never re-expose a value after a formula stops
  // referencing a hidden input, including through a downstream formula.
  await request(
    table + "/formulas",
    owner,
    200,
    "PUT",
    cmd({
      name: "Total",
      expression: "{Quantity} * 2",
      field_id: total,
      expected_version: t.version,
    }),
  );
  const replay = await request(record, e, 200, "PATCH", editRequest);
  assert.equal(replay.values[total], undefined);
  assert.equal(replay.values[double], undefined);
  assert.equal((await request(record, e)).values[double], "20");
  await member(editor.id, other);
  await rule(0, {}, deny);
  assert.deepEqual(await request(tables, e), []);
  await rule(1, {}, person);
  assert.equal((await request(table + "/permissions", e)).write, false);
  await rule(null, {}, person);
  await request(table, e, 404);
  await member(editor.id, other, false);
  await rule(null);
  await change({
    operation: "view",
    name: "Counts",
    table_id: t.id,
    fields: [qty, hours, double],
  });
  const saved = (await request(acl, owner)).views[0];
  const resource = { view_id: saved.id },
    url = views + "/" + saved.id;
  await request(url, e, 404);
  await rule(2, resource);
  assert.equal((await request(views, e)).length, 1);
  assert.deepEqual(await request(tables, e), []);
  await request(record, e, 404);
  await request(table, e, 404);
  safe(await request(url, e));
  await request(table + "/records/export", e, 404);
  const viewLayout = path + "/grid-layouts/view/" + saved.id;
  await request(layout,e,404);
  await request(viewLayout,e,400,"PUT",prefs([layoutColumn(cost)]));
  assert.equal(await request(viewLayout,e,200,"PUT",prefs([layoutColumn(qty,220,true)])),1);
  assert.deepEqual((await request(viewLayout,e)).columns,[layoutColumn(qty,220,true)]);
  await search(needle, 404);
  const projected = {
    view_id: saved.id,
    version: (await request(url, e)).version,
    query: "5",
  };
  assert.equal((await search(projected)).hits[0].record_id, created.id);
  await search({ ...projected, field_id: cost }, 403);
  await search({ ...projected, table_id: t.id }, 400);
  const limited = await issue(
    editor.id,
    ["workspace_read", "table_read"],
    [t.id],
  );
  const endpoint = url + "/records/" + created.id;
  const update = cmd({ expected_revision: 2, values: { [qty]: "6" } });
  await rule(0, {}, person);
  await request(url, e, 404);
  await request(viewLayout,e,404);
  await search(projected, 404);
  assert.deepEqual(await request(views, e), []);
  await rule(1, {}, person);
  await request(url, e);
  await request(endpoint, e, 403, "PATCH", update);
  await rule(null, {}, person);
  await rule(1, { field_id: qty }, person);
  await request(endpoint, e, 403, "PATCH", update);
  await rule(null, { field_id: qty }, person);
  for (const token of [limited.token, v])
    await request(endpoint, token, 403, "PATCH", update);
  await request(
    endpoint,
    e,
    403,
    "PATCH",
    cmd({ expected_revision: 2, values: { [cost]: "4" } }),
  );
  safe(await request(endpoint, e, 200, "PATCH", update));
  assert.equal((await request(record, owner)).values[qty], "6");
  await (
    await import("./view-checks.mjs")
  ).viewChecks({
    change,
    request,
    owner,
    e,
    limited,
    views,
    url,
    t,
    qty,
    hours,
    endpoint,
    person,
    rule,
  });
  // Cross two calculation batches with a partially filled final page.
  const summaryTable = await request(table, owner);
  const extended = await request(
    table + "/fields",
    owner,
    201,
    "POST",
    cmd({
      name: "Region",
      kind: "text",
      expected_version: summaryTable.version,
    }),
  );
  const region = extended.fields.find((f) => f.name === "Region").id;
  const column = (id) => "f_" + id.replaceAll("-", "");
  sql(`INSERT INTO workspace.t_${t.id.replaceAll("-", "")}(id,revision,${column(qty)},${column(region)})
    SELECT gen_random_uuid(),1,3,'District '||(n%13) FROM generate_series(1,260) n`);
  const report = await request(
    views,
    owner,
    200,
    "POST",
    cmd({
      table_id: t.id,
      name: "District overview",
      expected_version: 0,
      layout: { filters: [{ field: region, op: "filled" }] },
    }),
  );
  const source = views + "/" + report.id;
  const blocks = [
    { kind: "count" },
    { kind: "sum", field: double },
    { kind: "bars", field: region },
  ];
  const [count, indicator, chart] = await request(
    source + "/summaries",
    owner,
    200,
    "POST",
    { expected_version: 1, blocks },
  );
  assert.equal(count.value, "260");
  assert.equal(indicator.value, "3120");
  assert.equal(chart.bars.length, 10);
  assert.equal(chart.other, 60);
  assert.equal(
    chart.bars.reduce((n, b) => n + b.count, chart.other),
    260,
  );
  const config = {
    title: region,
    mode: "cards",
    details: [],
    summaries: blocks,
    page: {
      sections: [{ heading: "Region", columns: 1, fields: [region] }],
      position: "right",
    },
  };
  const saveLayout = (layout, status) =>
    request(
      source + "/interfaces",
      owner,
      status,
      "POST",
      cmd({
        name: "District metrics",
        expected_version: 0,
        layout,
      }),
    );
  await saveLayout(
    { ...config, summaries: [{ kind: "sum", field: region }] },
    400,
  );
  const draft = await saveLayout(config, 200);
  const pub = source + "/interfaces/" + draft.id + "/publication";
  const live = () => request(source + "/published", e);
  const mutate = (revision, change, status = 200) =>
    request(
      pub,
      owner,
      status,
      "POST",
      cmd({ expected_revision: revision, change }),
    );
  await request(pub, e, 403);
  const restrictedOwner = await issue(
    (await request("/me", owner)).principal_id,
    ["workspace_manage", "workspace_read", "table_read"],
  );
  await request(pub, restrictedOwner.token, 403);
  const direct = { people: [editor.id], groups: [] };
  const team = { people: [], groups: [group.id] };
  const first = cmd({
    expected_revision: 0,
    change: { action: "publish", version: 1, ...direct },
  });
  await request(pub, e, 403, "POST", first);
  await mutate(
    0,
    { action: "publish", version: 1, people: [], groups: [] },
    400,
  );
  await mutate(
    0,
    { action: "publish", version: 1, people: [randomUUID()], groups: [] },
    400,
  );
  const receipt = await request(pub, owner, 200, "POST", first);
  assert.deepEqual(await request(pub, owner, 200, "POST", first), receipt);
  await request(source + "/published", e, 404);
  const access = { view_id: report.id };
  await rule(1, access, person);
  assert.equal((await live())[0].version, 1);
  assert.deepEqual(await request(source + "/interfaces", e), []);
  await rule(0, { field_id: region }, person);
  await request(source + "/published", e, 403);
  await rule(null, { field_id: region }, person);
  await rule(0, { field_id: double }, person);
  assert.deepEqual(await live(), []);
  await rule(null, { field_id: double }, person);
  await request(
    source + "/interfaces",
    owner,
    200,
    "POST",
    cmd({
      id: draft.id,
      name: "Private changes",
      layout: { ...config, mode: "list" },
      expected_version: 1,
    }),
  );
  assert.equal((await live())[0].name, "District metrics");
  await mutate(1, { action: "rollback", version: 2 }, 400);
  await mutate(1, { action: "publish", version: 2, ...team });
  await mutate(1, { action: "unpublish" }, 409);
  assert.equal((await live())[0].layout.mode, "list");
  await member(editor.id, group, false);
  assert.deepEqual(await live(), []);
  await mutate(2, { action: "rollback", version: 1 });
  assert.deepEqual(await live(), []);
  await member(editor.id);
  assert.equal((await live())[0].layout.mode, "cards");
  await mutate(3, { action: "audience", people: [viewer.id], groups: [] });
  assert.deepEqual(await live(), []);
  await mutate(4, { action: "unpublish" });
  assert.equal((await request(pub, owner)).history.length, 5);
  assert.equal((await request(source + "/interfaces", owner))[0].version, 2);
  console.log(
    "Publication, audience isolation, grant changes, immutable releases, rollback and withdrawal passed.",
  );
  assert.deepEqual(
    (await request(source + "/interfaces", owner))[0].layout.summaries,
    blocks,
  );
  await change({ operation: "remove_view", id: report.id });
  await rule(0, resource, person);
  await request(url, e, 404);
  await rule(null, resource, person);
  await rule(0, { field_id: randomUUID() }, person, 404);
  await rule(2, { field_id: qty, view_id: saved.id }, person, 400);
  await change({ operation: "remove_group", id: group.id });
  await request(url, e, 404);
  await change({ operation: "remove_view", id: saved.id });
  assert.deepEqual(await request(views, owner), []);
  const catalog = await request(
    tables,
    owner,
    201,
    "POST",
    cmd({ name: "Search samples" }),
  );
  const sample = await request(
    tables + "/" + catalog.id + "/fields",
    owner,
    201,
    "POST",
    cmd({ name: "Label", kind: "text", expected_version: catalog.version }),
  );
  const col = sample.fields[0].id;
  sql(`INSERT INTO workspace.t_${sample.id.replaceAll("-", "")}(id,f_${col.replaceAll("-", "")})
    SELECT lpad(n::text,32,'0')::uuid, CASE WHEN n=205 THEN 'Café 50%_' ELSE 'Other' END
    FROM generate_series(1,205) n`);
  const filter = {
    table_id: sample.id,
    version: sample.version,
    query: "CAFE\u0301 50%_",
  };
  let page = await search(filter, 200, owner);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(page.hits, []);
    assert(page.next_cursor);
    page = await search({ ...filter, after: page.next_cursor }, 200, owner);
  }
  assert.equal(page.next_cursor, null);
  assert.equal(page.hits.length, 1);
  const hit = page.hits[0];
  assert.equal(hit.excerpt, "Café 50%_");
  assert.equal(
    (
      await request(
        tables + "/" + catalog.id + "/records?after=" + hit.after,
        owner,
      )
    ).records[0].id,
    hit.record_id,
  );
  const ordered = await request(
    views,
    owner,
    200,
    "POST",
    cmd({
      name: "Sorted search",
      table_id: catalog.id,
      expected_version: 0,
      layout: {
        filters: [],
        sorts: [{ field: col, descending: true }],
        hidden: [],
      },
    }),
  );
  const viewQuery = { view_id: ordered.id, version: 1, query: "Other" };
  const found = new Set();
  let after;
  do {
    const next = await search({ ...viewQuery, after }, 200, owner);
    for (const row of next.hits) {
      assert(!found.has(row.record_id));
      found.add(row.record_id);
    }
    after = next.next_cursor;
  } while (after);
  assert.equal(found.size, 204);
  await change({ operation: "remove_view", id: ordered.id });
  console.log(
    "Authorized search passed projection, revocation, literal matching and three-page navigation.",
  );
  console.log(
    "Group, individual, field, cached and replayed record, derived field and saved view checks passed.",
  );
}
