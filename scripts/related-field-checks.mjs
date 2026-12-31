import assert from "node:assert/strict";
export async function checkRelatedFields({
  request,
  owner,
  root,
  cmd,
  p,
  c,
  parent,
  child,
  rel,
  platform,
  linkPath,
  viewer,
  view,
  get,
  patch,
  rec,
  del,
  sql,
  self,
  person,
  selfRel,
}) {
  const path = (t) => root + "/tables/" + t.id;
  const field = async (t, name, kind, related, status = 201) => {
    const current = await get(t);
    const result = await request(
      path(t) + "/fields",
      owner,
      status,
      "POST",
      cmd({ expected_version: current.version, name, kind, related }),
    );
    return result?.fields?.at(-1)?.id;
  };
  const read = (t, row, token = owner) =>
    request(path(t) + "/records/" + row.id, token);
  const cost = await field(c, "Fee", "decimal");
  const spec = { relationship_id: rel.id, children: true };
  const label = c.fields[1].id;
  const linked = await field(p, "Services", "linked_record", {
    ...spec,
    target_field: label,
  });
  const lookup = await field(p, "Labels", "lookup", {
    ...spec,
    target_field: label,
  });
  const count = await field(p, "Service count", "count", spec);
  const platformCount = await field(p, "Platform count", "count", {
    ...spec,
    relationship_id: platform.id,
  });
  const parentName = await field(c, "Parent name", "lookup", {
    ...spec,
    children: false,
    target_field: p.fields[0].id,
  });
  await field(
    p,
    "Bad total",
    "rollup",
    { ...spec, target_field: label, operation: "sum" },
    400,
  );
  await field(
    p,
    "Bad lookup",
    "lookup",
    { ...spec, target_field: parentName },
    400,
  );
  await field(c, "Wrong end", "count", spec, 400);
  const rollups = {};
  for (const operation of ["sum", "average", "min", "max"])
    rollups[operation] = await field(p, operation, "rollup", {
      ...spec,
      target_field: cost,
      operation,
    });
  let t = await get(p);
  t = await request(
    path(p) + "/formulas",
    owner,
    200,
    "PUT",
    cmd({
      expected_version: t.version,
      name: "Doubled",
      expression: "{sum} * 2",
    }),
  );
  const doubled = t.fields.at(-1).id;
  let row = await read(p, parent);
  assert.equal(row.values[count], "1");
  assert.equal(row.values[platformCount], "1");
  assert.equal(row.values[rollups.sum], null);
  assert.equal(row.values[linked].items[0].id, child.id);
  assert.deepEqual(row.values[lookup].items, ["Arcavin"]);
  assert.equal((await read(c, child)).values[parentName], "HomeLab");
  const generation = () =>
    sql(
      "SELECT generation FROM metadata.calculation_jobs WHERE table_id='" +
        p.id +
        "'",
    );
  const before = generation();
  const updated = await patch(c, child, { [cost]: "0.1" });
  assert.notEqual(generation(), before);
  const extra = await rec(c, { [c.fields[0].id]: parent.id, [cost]: "0.2" });
  row = await read(p, parent);
  assert.equal(row.values[count], "2");
  assert.deepEqual(
    Object.values(rollups).map((id) => row.values[id]),
    ["0.3", "0.15", "0.1", "0.2"],
  );
  assert.equal(row.values[doubled], "0.6");
  await patch(p, parent, { [count]: "8" }, 400);
  const reports = await field(self, "Reports", "count", {
    relationship_id: selfRel.id,
    children: true,
  });
  assert.equal((await read(self, person)).values[reports], "1");
  const deny = (field_id, level) =>
    request(root + "/acl", owner, 204, "POST", {
      operation: "rule",
      table_id: c.id,
      field_id,
      principal_id: viewer,
      level,
    });
  // Seed a full-access result to exercise the cache hit under narrower rights.
  sql(`UPDATE metadata.calculation_jobs SET completed_generation=generation WHERE table_id='${p.id}';
    INSERT INTO metadata.calculated_records(table_id,record_id,generation,result)
    SELECT table_id,'${parent.id}',generation,convert_from(decode('${Buffer.from(JSON.stringify(row)).toString("hex")}','hex'),'UTF8')::jsonb
    FROM metadata.calculation_jobs WHERE table_id='${p.id}'
    ON CONFLICT(table_id,record_id) DO UPDATE SET generation=excluded.generation,result=excluded.result`);
  await deny(cost, 0);
  const restricted = await read(p, parent, view.token);
  assert.equal(restricted.values[rollups.sum], undefined);
  assert.equal(restricted.values[doubled], undefined);
  assert.equal(restricted.values[count], "2");
  await deny(cost, null);
  await deny(c.fields[0].id, 0);
  assert.equal((await read(p, parent, view.token)).values[count], undefined);
  await deny(c.fields[0].id, null);
  await request(
    path(c) + "/fields/" + cost,
    owner,
    409,
    "PATCH",
    cmd({
      expected_version: (await get(c)).version,
      name: "Fee",
      kind: "text",
    }),
  );
  await request(
    linkPath,
    owner,
    200,
    "DELETE",
    cmd({ parent_record: parent.id, child_record: child.id }),
  );
  assert.equal((await read(p, parent)).values[platformCount], "0");
  const overflow = [];
  for (let i = 0; i < 19; i++)
    overflow.push(await rec(c, { [c.fields[0].id]: parent.id, [cost]: "1" }));
  row = await read(p, parent);
  for (const id of [linked, lookup]) {
    assert.equal(row.values[id].items.length, 20);
    assert.equal(row.values[id].total, 21);
  }
  assert.equal(row.values[count], "21");
  assert.equal(row.values[rollups.sum], "19.3");
  for (const item of overflow) await del(c, item);
  await del(c, extra);
  await del(c, updated);
  row = await read(p, parent);
  assert.equal(row.values[count], "0");
  assert.deepEqual(row.values[linked].items, []);
  const rate = await field(p, "Rate", "decimal");
  const project = await rec(p, { [rate]: "12.25" });
  const inherited = await field(c, "Project rate", "lookup", {
    ...spec,
    children: false,
    target_field: rate,
  });
  const services = await request(
    path(c) + "/formulas",
    owner,
    200,
    "PUT",
    cmd({
      expected_version: (await get(c)).version,
      name: "Adjusted rate",
      expression: "{Project rate} + 1",
    }),
  );
  const service = await rec(c, { [c.fields[0].id]: project.id });
  assert.equal(service.values[inherited], "12.25");
  assert.equal(service.values[services.fields.at(-1).id], "13.25");
  await del(c, service);
  await del(p, project);
  console.log(
    "Native and platform fields, rollups, lookups, formulas, ACLs and invalidation passed.",
  );
}
