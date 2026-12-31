import assert from "node:assert/strict";
export async function validationChecks(request, root, owner, command, other) {
  let t = await request(
    root,
    owner,
    201,
    "POST",
    command({ name: "Validation" }),
  );
  const path = root + "/" + t.id;
  for (const kind of ["text", "decimal", "date", "checkbox"]) {
    t = await request(
      path + "/fields",
      owner,
      201,
      "POST",
      command({ kind, name: kind, expected_version: t.version }),
    );
  }
  const [text, num, date, check] = t.fields.map((f) => f.id);
  const route = (id) => path + "/fields/" + id + "/validation";
  const rules = (opts = {}) => ({ required: false, unique: false, ...opts });
  const preview = (id, opts, status = 200) =>
    request(route(id), owner, status, "POST", {
      expected_version: t.version,
      rules: rules(opts),
    });
  const apply = async (id, opts, status = 200) => {
    const body = command({ expected_version: t.version, rules: rules(opts) });
    const result = await request(route(id), owner, status, "PUT", body);
    if (status === 200) {
      assert.equal(result.version, t.version + 1);
      t = result;
      assert.deepEqual(
        await request(route(id), owner, status, "PUT", body),
        result,
      );
    }
  };
  for (const method of ["POST", "PUT"])
    await request(route(text), other, 404, method, {
      ...(method === "PUT" ? command({}) : {}),
      expected_version: t.version,
      rules: rules(),
    });
  const add = (values, status = 201) =>
    request(path + "/records", owner, status, "POST", command({ values }));
  const update = (r, values, status = 200) =>
    request(
      path + "/records/" + r.id,
      owner,
      status,
      "PATCH",
      command({ expected_revision: r.revision, values }),
    );
  const key = { required: true, unique: true };
  const a = await add({ [text]: "alpha" });
  const b = await add({ [text]: "alpha" });
  const c = await add({ [text]: " \t" });
  const d = await add({});
  const report = await preview(text, key);
  assert.deepEqual(
    [report.total, report.invalid, report.duplicates, report.missing],
    [4, 4, 2, 2],
  );
  assert.equal(report.examples.length, 4);
  await apply(text, key, 409);
  await update(b, { [text]: "beta" });
  await update(c, { [text]: "gamma" });
  await update(d, { [text]: "delta" });
  assert.equal((await preview(text, key)).invalid, 0);
  const race = await add({});
  await apply(text, key, 409);
  await update(race, { [text]: "epsilon" });
  await apply(text, key);
  assert.equal(
    (await request(path, owner)).fields[0].validation.required,
    true,
  );
  assert.equal((await add({}, 400)).error.code, "field_validation");
  const concurrent = await Promise.all([
    add({ [text]: "parallel" }, [201, 400, 409]),
    add({ [text]: "parallel" }, [201, 400, 409]),
  ]);
  // A simultaneous exclusion check can abort one transaction with a retryable conflict.
  assert.equal(concurrent.filter((r) => r.status === 201).length, 1);
  const loser = concurrent.find((r) => r.status !== 201);
  const rejected =
    loser.status === 409 ? await add({ [text]: "parallel" }, 400) : loser.data;
  assert.equal(rejected.error.code, "duplicate_value");
  const prior = await add({ [text]: "reserved" });
  await update(prior, { [text]: "later" });
  const change = (await request(path + "/records/history", owner))[0];
  await add({ [text]: "reserved" });
  const failure = await request(
    path + "/records/history",
    owner,
    400,
    "POST",
    command({ change_id: change.id }),
  );
  assert.equal(failure.error.code, "duplicate_value");
  assert.equal(
    (await request(path + "/records/" + prior.id, owner)).values[text],
    "later",
  );
  await add({ [text]: "\n" }, 400);
  await add({ [text]: "alpha" }, 400);
  await add({ [text]: "a".repeat(9000) });
  await add({ [text]: "a".repeat(9000) }, 400);
  await update(a, { [text]: null }, 400);
  await request(
    path + "/fields/" + text,
    owner,
    409,
    "PATCH",
    command({ expected_version: t.version, name: "Number", kind: "decimal" }),
  );
  await preview(text, { minimum: "1" }, 400);
  await preview(check, { unique: true }, 400);
  await preview(num, { minimum: "2", maximum: "1" }, 400);
  const range = {
    minimum: "-0.5",
    maximum: "9007199254740993.01",
    unique: true,
  };
  await apply(num, range);
  await add({ [text]: "low", [num]: range.minimum });
  await add({ [text]: "high", [num]: range.maximum });
  await add({ [text]: "out", [num]: "9007199254740993.02" }, 400);
  await add({ [text]: "repeat", [num]: "-0.50" }, 400);
  assert.equal((await preview(num, { minimum: "0" })).outside, 1);
  await preview(date, { minimum: "2025-02-29" }, 400);
  await apply(date, { maximum: "2026-12-31" });
  await add({ [text]: "future", [date]: "2027-01-01" }, 400);
  const batch = (values) =>
    request(
      path + "/records/batch",
      owner,
      400,
      "POST",
      command({
        expected_version: t.version,
        change: { operation: "create", rows: values },
      }),
    );
  await batch([{ [text]: "one" }, { [text]: "one" }]);
  await add({ [text]: "one" });
  await apply(text, {});
  await add({});
  await add({ [text]: "alpha" });
  const fields = path + "/fields";
  const newField = {
    name: "Priority",
    kind: "single_select",
    options: ["High", "Low"],
    option_colors: ["#aacc55", "#1144dd"],
    description: "Review order",
    expected_version: t.version,
  };
  await request(
    fields,
    owner,
    409,
    "POST",
    command({
      ...newField,
      settings: { default_value: "Low", rules: rules({ required: true }) },
    }),
  );
  t = await request(
    fields,
    owner,
    201,
    "POST",
    command({
      ...newField,
      settings: { default_value: "Low", rules: rules() },
    }),
  );
  assert.equal(t.fields.at(-1).default_value, "Low");
  assert.equal(t.fields.at(-1).description, "Review order");
  assert.deepEqual(t.fields.at(-1).option_colors, newField.option_colors);
  t = await request(
    fields,
    owner,
    201,
    "POST",
    command({
      name: "Copy",
      kind: "text",
      copy_values_from: text,
      expected_version: t.version,
      position: 1,
    }),
  );
  const copy = t.fields[1].id;
  const page = await request(path + "/records", owner);
  assert(page.records.some((r) => r.values[copy] === "alpha"));
  const trial = await request(
    fields + "/" + copy,
    owner,
    200,
    "PATCH",
    command({ name: "Preview", preview: true, expected_version: t.version }),
  );
  assert.equal(trial.fields[1].name, "Preview");
  const unchanged = await request(path, owner);
  assert.equal(unchanged.version, t.version);
  assert.equal(unchanged.fields[1].name, "Copy");
  const remove = fields + "/" + copy + "/delete";
  const body = command({ expected_version: t.version });
  await request(remove, other, 404, "POST", body);
  t = await request(remove, owner, 200, "POST", body);
  assert(!t.fields.some((f) => f.id === copy));
  assert.deepEqual(await request(remove, owner, 200, "POST", body), t);
  const views = root.slice(0, -7) + "/views";
  const saved = await request(
    views,
    owner,
    200,
    "POST",
    command({
      name: "Field dependency",
      table_id: t.id,
      expected_version: 0,
      personal: true,
      layout: { hidden: [], filters: [], sorts: [] },
    }),
  );
  await request(
    fields + "/" + text + "/delete",
    owner,
    409,
    "POST",
    command({ expected_version: t.version }),
  );
  await request(
    views + "/" + saved.id + "/delete",
    owner,
    204,
    "POST",
    command({ expected_version: 1, personal: true, table_id: t.id }),
  );
  console.log("Atomic field settings, copy and deletion passed.");
  console.log(
    "Field validation scans, activation races, required values, exact ranges and uniqueness passed.",
  );
}
