import assert from "node:assert/strict";
export async function defaultChecks(request, root, owner, cmd, other) {
  let t = await request(
    root,
    owner,
    201,
    "POST",
    cmd({ name: "Default checks" }),
  );
  const path = root + "/" + t.id;
  for (const kind of ["text", "decimal", "checkbox", "date"]) {
    t = await request(
      path + "/fields",
      owner,
      201,
      "POST",
      cmd({ name: kind, kind, expected_version: t.version }),
    );
  }
  const [title, num, check, date] = t.fields.map((f) => f.id);
  const create = (values) =>
    request(path + "/records", owner, 201, "POST", cmd({ values }));
  const original = await create({});
  const endpoint = (id) => path + "/fields/" + id + "/default";
  async function set(id, value, status = 200) {
    const body = cmd({ expected_version: t.version, value });
    const result = await request(endpoint(id), owner, status, "PUT", body);
    if (status === 200) {
      assert.equal(result.version, t.version + 1);
      assert.deepEqual(
        await request(endpoint(id), owner, 200, "PUT", body),
        result,
      );
      await request(
        endpoint(id),
        owner,
        409,
        "PUT",
        cmd({ expected_version: t.version, value }),
      );
      t = result;
    }
  }
  await request(
    endpoint(title),
    other,
    404,
    "PUT",
    cmd({ expected_version: t.version, value: "no" }),
  );
  await set(title, "Pending");
  await set(num, "9007199254740993.2500");
  await set(check, false);
  await set(date, "2026-02-29", 400);
  await set(date, "2026-01-01");
  assert.equal(
    (await request(path + "/records/" + original.id, owner)).values[title],
    null,
  );
  const created = await create({});
  assert.equal(created.values[title], "Pending");
  assert.equal(created.values[num], "9007199254740993.25");
  assert.equal(created.values[check], false);
  const cleared = await create({ [title]: null, [check]: true });
  assert.equal(cleared.values[title], null);
  assert.equal(cleared.values[check], true);
  const edited = await request(
    path + "/records/" + cleared.id,
    owner,
    200,
    "PATCH",
    cmd({ expected_revision: 1, values: { [check]: false } }),
  );
  assert.equal(edited.values[title], null);
  await request(
    path + "/fields/" + title + "/validation",
    owner,
    400,
    "PUT",
    cmd({
      expected_version: t.version,
      rules: { required: false, unique: true },
    }),
  );
  await request(path + "/fields/" + date + "/validation", owner, 400, "POST", {
    expected_version: t.version,
    rules: { required: false, unique: false, maximum: "2025-01-01" },
  });
  const views = root.slice(0, -7) + "/views";
  const saved = await request(
    views,
    owner,
    200,
    "POST",
    cmd({
      table_id: t.id,
      expected_version: 0,
      name: "Ready",
      layout: {
        group: num,
        filters: [
          { field: title, op: "eq", value: "Ready" },
          { field: date, op: "empty" },
        ],
      },
    }),
  );
  const view = views + "/" + saved.id;
  const page = await request(view, owner);
  assert.deepEqual(page.defaults, { [title]: "Ready", [date]: null });
  const add = (values, status = 201) =>
    request(
      view + "/records",
      owner,
      status,
      "POST",
      cmd({ expected_version: page.version, values }),
    );
  const grouped = await add({ [num]: "0" });
  assert.equal(grouped.values[title], "Ready");
  assert.equal(grouped.values[num], "0");
  assert.equal(grouped.values[date], null);
  assert.equal(grouped.values[check], false);
  await add({ [title]: "No" }, 400);
  await set(title, null);
  assert.equal((await create({})).values[title], null);
  console.log(
    "Default inheritance, explicit blanks, saved filters, groups and revisions passed.",
  );
}
