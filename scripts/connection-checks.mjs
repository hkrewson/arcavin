import assert from "node:assert/strict";
export async function checkConnections({
  request,
  owner,
  root,
  cmd,
  table,
  get,
  view,
}) {
  const p = await table("Reading list", [["Name", "text"]]),
    c = await table("Notes", [
      ["Note", "text"],
      ["Reference", "uuid"],
    ]);
  const call = (route, body, status = 200, actor = owner) =>
    request(root + "/relationships/" + route, actor, status, "POST", body);
  const graph = () => request(root + "/relationships/graph", owner);
  const parent = await request(
    root + "/tables/" + p.id + "/records",
    owner,
    201,
    "POST",
    cmd({ values: { [p.fields[0].id]: "Spring" } }),
  );
  const child = await request(
    root + "/tables/" + c.id + "/records",
    owner,
    201,
    "POST",
    cmd({ values: { [c.fields[1].id]: parent.id } }),
  );
  const plan = cmd({
    name: "Reading notes",
    description: "Annotations",
    parent_table: p.id,
    child_table: c.id,
    child_field: c.fields[1].id,
    expected_parent_version: p.version,
    expected_child_version: c.version,
    fields: [
      {
        children: true,
        name: "Notes",
        kind: "linked_record",
        target_field: c.fields[0].id,
      },
      {
        children: false,
        name: "Entry",
        kind: "linked_record",
        target_field: p.fields[0].id,
      },
    ],
  });
  assert.equal((await call("plan", plan)).valid, true);
  assert(!(await graph()).occurrences.some((o) => o.table_id === p.id));
  await call("connect", plan, 404, view.token);
  await call(
    "connect",
    cmd({
      ...plan,
      fields: [plan.fields[0], { ...plan.fields[1], name: "Note" }],
    }),
    409,
  );
  assert.equal((await get(p)).fields.length, 1);
  assert(!(await graph()).occurrences.some((o) => o.table_id === p.id));
  const r = await call("connect", plan);
  assert.deepEqual(await call("connect", plan), r);
  assert.equal(r.description, plan.description);
  const fields = [(await get(p)).fields.at(-1), (await get(c)).fields.at(-1)];
  for (const field of fields)
    assert.equal(field.related.spec.relationship_id, r.id);
  const change = cmd({
    id: r.id,
    expected_version: r.version,
    change: { action: "edit", name: "Annotations", description: "Updated" },
  });
  await call("manage", change);
  await call("manage", change);
  await call(
    "manage",
    cmd({ id: r.id, expected_version: 1, change: change.change }),
    409,
  );
  const updated = (
    await request(root + "/relationships/graph?impact=" + r.id, owner)
  ).relationships.find((x) => x.id === r.id);
  assert.equal(updated.description, "Updated");
  assert.equal(updated.link_count, 1);
  const remove = cmd({
    id: r.id,
    expected_version: updated.version,
    change: {
      action: "remove",
      confirmation: updated.name,
      fields: fields.map((f) => f.id),
      links: 1,
    },
  });
  await call(
    "manage",
    { ...remove, change: { ...remove.change, fields: [] } },
    409,
  );
  await call("manage", remove, 403, view.token);
  await call(
    "manage",
    { ...remove, change: { ...remove.change, links: 0 } },
    409,
  );
  await call(
    "manage",
    { ...remove, change: { ...remove.change, confirmation: "wrong name" } },
    409,
  );
  await call("manage", remove);
  const retained = await request(
    root + "/tables/" + c.id + "/records/" + child.id,
    owner,
  );
  assert.equal(retained.values[c.fields[1].id], parent.id);
  await call("manage", remove);
  assert.equal((await get(c)).fields.length, 2);
  assert.equal((await get(p)).fields.length, 1);
  assert(!(await graph()).relationships.some((x) => x.id === r.id));
  console.log(
    "Automatic roles, linked fields, rollback, edit and native removal passed.",
  );
}
