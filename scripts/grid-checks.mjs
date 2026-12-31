import assert from "node:assert/strict";
export async function gridChecks(request, root, owner, command) {
  let t = await request(
    root,
    owner,
    201,
    "POST",
    command({ name: "Grid checks" }),
  );
  const base = root + "/" + t.id,
    fields = base + "/fields";
  const add = async (name, position) =>
    (t = await request(
      fields,
      owner,
      201,
      "POST",
      command({ expected_version: t.version, name, kind: "text", position }),
    ));
  await add("Code");
  const id = t.fields[0].id;
  await add("Before", 0);
  await add("After", 2);
  assert.deepEqual(
    t.fields.map((f) => f.name),
    ["Before", "Code", "After"],
  );
  const row = await request(
    base + "/records",
    owner,
    201,
    "POST",
    command({ values: { [id]: "123.45" } }),
  );
  const url = fields + "/" + id;
  const edit = command({
    expected_version: t.version,
    position: 0,
    name: "Price",
    kind: "decimal",
  });
  t = await request(url, owner, 200, "PATCH", edit);
  assert.deepEqual(await request(url, owner, 200, "PATCH", edit), t);
  assert.equal(t.fields[0].id, id);
  await request(url, owner, 409, "PATCH", { ...edit, ...command() });
  const patch = (data, status = 200) =>
    request(
      url,
      owner,
      status,
      "PATCH",
      command({ expected_version: t.version, name: "Price", ...data }),
    );
  await patch({ kind: "checkbox", name: "Failed" }, 400);
  await patch({ kind: "single_select", options: ["No"] }, 400);
  await patch({ position: 3 }, 400);
  assert.deepEqual(await request(base, owner), t);
  const get = () => request(base + "/records/" + row.id, owner);
  assert.equal((await get()).values[id], "123.45");
  assert.equal((await get()).revision, 2);
  t = await patch({ kind: "single_select", options: ["123.45", "Other"] });
  t = await patch({ kind: "decimal" });
  t = await request(
    base + "/formulas",
    owner,
    200,
    "PUT",
    command({
      name: "Total",
      expression: "{Price} * 2",
      position: 1,
      expected_version: t.version,
    }),
  );
  assert.equal(t.fields[1].name, "Total");
  await patch({ kind: "text" }, 409);
  t = await patch({ name: "Cost", position: 3 });
  assert.equal(t.fields[3].id, id);
  assert.match(t.fields[0].formula.expression, /\{Cost\}/);
  assert.equal((await get()).values[t.fields[0].id], "246.9");
  console.log(
    "Grid insertion, moves, conversion rollback and dependency checks passed.",
  );
  const types = [
    ["currency", ["EUR"], "9007199254740993.12", "1e3"],
    ["percent", [], "12.5", "NaN"],
    ["rating", [], "5", "6"],
    ["date", [], "2024-02-29", "2025-02-29"],
    ["multi_select", ["One", "Two"], ["Two", "One"], ["One", "One"]],
    [
      "attachment",
      [],
      { name: "note.txt", data: Buffer.alloc(65536, 42).toString("base64") },
      { name: "../x", data: "!!!" },
    ],
    ["collaborator", [], null, crypto.randomUUID()],
  ];
  const values = {};
  for (const [kind, options, valid, invalid] of types) {
    t = await request(
      fields,
      owner,
      201,
      "POST",
      command({ expected_version: t.version, name: kind, kind, options }),
    );
    const f = t.fields.at(-1);
    values[f.id] = valid ?? Object.keys(f.collaborators)[0];
    assert.ok(values[f.id]);
    await request(
      base + "/records",
      owner,
      400,
      "POST",
      command({ values: { [f.id]: invalid } }),
    );
  }
  for (const data of ["!!!", Buffer.alloc(65537).toString("base64")]) {
    await request(
      base + "/records",
      owner,
      400,
      "POST",
      command({ values: { [t.fields.at(-2).id]: { name: "note.txt", data } } }),
    );
  }
  const saved = await request(
    base + "/records",
    owner,
    201,
    "POST",
    command({ values }),
  );
  const loaded = await request(base + "/records/" + saved.id, owner);
  for (const [k, v] of Object.entries(values))
    assert.deepEqual(loaded.values[k], v);
  const alter = (f, kind, options = [], status = 400) =>
    request(
      fields + "/" + f.id,
      owner,
      status,
      "PATCH",
      command({ name: f.name, expected_version: t.version, kind, options }),
    );
  await alter(t.fields.at(-3), "multi_select", ["Two"]);
  await alter(t.fields.at(-2), "text");
  await alter(t.fields.at(-1), "uuid");
  await alter(t.fields.at(-7), "rating");
  t = await alter(t.fields.at(-7), "decimal", [], 200);
  t = await alter(t.fields.at(-7), "currency", ["EUR"], 200);
  t = await request(
    base + "/formulas",
    owner,
    200,
    "PUT",
    command({
      name: "Calculation",
      expression: "{percent} * {rating}",
      expected_version: t.version,
    }),
  );
  assert.equal(
    (await request(base + "/records/" + saved.id, owner)).values[
      t.fields.at(-1).id
    ],
    "62.5",
  );
  console.log(
    "Expanded field storage, validation, conversion and formulas passed.",
  );
}
