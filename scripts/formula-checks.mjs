import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
export async function formulaChecks({
  request,
  sql,
  owner,
  ws,
  editor,
  viewer,
  edit,
  view,
  grant,
  issue,
}) {
  const root = `/workspaces/${ws}`,
    command = (body) => ({ request_id: randomUUID(), ...body });
  let table = await request(
    root + "/tables",
    owner,
    201,
    "POST",
    command({ name: "Formula fixtures" }),
  );
  const path = `${root}/tables/${table.id}`;
  for (const [name, kind] of [
    ["Cost", "decimal"],
    ["Quantity", "decimal"],
    ["Label", "text"],
  ])
    table = await request(
      path + "/fields",
      owner,
      201,
      "POST",
      command({ name, kind, expected_version: table.version }),
    );
  const [cost, quantity, text] = table.fields.map((f) => f.id);
  const createVar = (scope, kind, name, value) =>
    request(
      path + "/variables",
      owner,
      201,
      "POST",
      command({ scope, kind, name, value }),
    );
  let local = await createVar("table", "decimal", "Rate", "0.1");
  let dataset = await createVar("dataset", "decimal", "Rate", "2");
  let global = await createVar("global", "decimal", "Rate", "1");
  await createVar("table", "text", "Note", "");
  await createVar("table", "boolean", "Enabled", false);
  const record = await request(
    path + "/records",
    owner,
    201,
    "POST",
    command({
      values: { [cost]: "12.5", [quantity]: "2", [text]: "No coercion" },
    }),
  );
  const expression =
    "ROUND({Cost} * {Quantity} * (1 + $table.{Rate}) * $dataset.{Rate} + $global.{Rate}, 2)";
  const preview = await request(
    path + "/formulas/preview",
    owner,
    200,
    "POST",
    { expression, record_id: record.id },
  );
  assert.equal(preview.valid, true);
  assert.equal(preview.value, "56");
  assert.equal(preview.formula.variable_dependencies.length, 3);
  let save = command({
    name: "Total",
    expression,
    expected_version: table.version,
  });
  table = await request(path + "/formulas", owner, 200, "PUT", save);
  assert.deepEqual(
    await request(path + "/formulas", owner, 200, "PUT", save),
    table,
  );
  const total = table.fields.at(-1).id;
  let result = await request(path + "/records/" + record.id, owner);
  assert.equal(result.values[total], "56");
  assert.equal(result.formula_revisions[total], 1);
  assert.equal(result.variable_revisions[local.id], 1);
  await request(
    path + "/records/" + record.id,
    owner,
    400,
    "PATCH",
    command({ expected_revision: 1, values: { [total]: null } }),
  );
  result = await request(
    path + "/records/" + record.id,
    owner,
    200,
    "PATCH",
    command({ expected_revision: 1, values: { [cost]: "10" } }),
  );
  assert.equal(result.values[total], "45");
  local = await request(
    path + "/variables/" + local.id,
    owner,
    200,
    "PATCH",
    command({ expected_version: 1, name: "Reserve rate", value: "0.2" }),
  );
  result = await request(path + "/records/" + record.id, owner);
  assert.equal(result.values[total], "49");
  assert.equal(result.variable_revisions[local.id], 2);
  assert.equal(result.revision, 2);
  table = await request(path, owner);
  assert(
    table.fields
      .find((f) => f.id === total)
      .formula.expression.includes("$table.{Reserve rate}"),
  );
  table = await request(
    path + "/fields/" + cost,
    owner,
    200,
    "PATCH",
    command({ name: "Unit {cost}\\", expected_version: table.version }),
  );
  const displayed = table.fields.find((f) => f.id === total).formula.expression;
  assert(displayed.includes("{Unit \\{cost\\}\\\\}"));
  assert.equal(
    (await request(path + "/records/" + record.id, owner)).values[total],
    "49",
  );
  assert.equal(
    (
      await request(path + "/formulas/preview", owner, 200, "POST", {
        expression: displayed,
        record_id: record.id,
        field_id: total,
      })
    ).value,
    "49",
  );
  table = await request(
    path + "/formulas",
    owner,
    200,
    "PUT",
    command({
      name: "Double",
      expression: "IF(1 >= 1, SUM({Total}, {Total}), 1/0)",
      expected_version: table.version,
    }),
  );
  const double = table.fields.at(-1).id;
  assert.equal(table.fields.at(-1).formula.language_version, 2);
  assert.equal(preview.formula.language_version, 1);
  assert.equal(
    sql(
      `SELECT language_version FROM metadata.formulas WHERE field_id='${double}'`,
    ),
    "2",
  );
  assert.equal(
    (await request(path + "/records/" + record.id, owner)).values[double],
    "98",
  );
  const tracePath = path + "/records/" + record.id + "/formulas/";
  const trace = tracePath + double + "/trace";
  const report = await request(trace, owner);
  assert.equal(report.record_id, record.id);
  assert.equal(report.truncated, false);
  assert.deepEqual(
    report.formulas.map((f) => [f.field_id, f.value]),
    [
      [double, "98"],
      [total, "49"],
    ],
  );
  assert.equal(
    report.formulas[0].steps.some((step) => step.error),
    false,
  );
  assert.equal(
    report.formulas[1].steps.filter((step) => step.variable_version).length,
    3,
  );
  await request(tracePath + cost + "/trace", owner, 404);
  await request(trace, view.token, 404);
  const before = await request(path, owner);
  for (const invalid of [
    "{Total} + 1",
    "{Double} + 1",
    "IF(0, {Double}, 1)",
    "SUM(1,)",
    "{Missing}+1",
    "{Label}+1",
    "$table.{Note}+1",
    "ROUND(1, 19)",
    "NOW()",
    "1 +",
  ]) {
    const p = await request(path + "/formulas/preview", owner, 200, "POST", {
      expression: invalid,
      field_id: total,
    });
    assert.equal(p.valid, false);
    await request(
      path + "/formulas",
      owner,
      400,
      "PUT",
      command({
        name: "Total",
        expression: invalid,
        field_id: total,
        expected_version: table.version,
      }),
    );
    assert.deepEqual(await request(path, owner), before);
  }
  const dep = await request(path + "/dependencies", owner);
  assert(dep.some((d) => d.field_id === double && d.fields.includes(total)));
  assert(
    dep.some((d) => d.field_id === total && d.variables.includes(local.id)),
  );
  // Replacing dependencies is atomic; old references are removed, not accumulated.
  table = await request(
    path + "/formulas",
    owner,
    200,
    "PUT",
    command({
      name: "Total",
      expression: "$global.{Rate} / {Quantity}",
      field_id: total,
      expected_version: table.version,
    }),
  );
  assert.equal(
    sql(
      `SELECT count(*) FROM metadata.formula_variable_dependencies WHERE field_id='${total}'`,
    ),
    "1",
  );
  result = await request(
    path + "/records/" + record.id,
    owner,
    200,
    "PATCH",
    command({ expected_revision: 2, values: { [quantity]: "0" } }),
  );
  assert.equal(result.values[total], null);
  assert.equal(result.formula_errors[total], "division_by_zero");
  assert.equal(result.formula_errors[double], "dependency_error");
  const failedTrace = await request(trace, owner);
  assert.equal(failedTrace.revision, result.revision);
  assert.deepEqual(
    failedTrace.formulas.map((f) => f.error),
    ["dependency_error", "division_by_zero"],
  );
  assert.equal(
    failedTrace.formulas[1].steps.find((v) => v.expression === "{Quantity}")
      .value,
    "0",
  );
  result = await request(
    path + "/records/" + record.id,
    owner,
    200,
    "PATCH",
    command({ expected_revision: 3, values: { [quantity]: null } }),
  );
  assert.equal(result.values[total], null);
  assert.deepEqual(result.formula_errors, {});
  result = await request(
    path + "/records/" + record.id,
    owner,
    200,
    "PATCH",
    command({ expected_revision: 4, values: { [quantity]: "3" } }),
  );
  assert.equal(result.values[total], "0.333333333333333333");
  // Decimal formula chains consume their dependency's defined 18-place result.
  assert.equal(result.values[double], "0.666666666666666666");
  const expected = table;
  const counts = sql("SELECT count(*) FROM metadata.audit_events");
  sql(
    "ALTER TABLE metadata.outbox ADD CONSTRAINT formula_reject CHECK(event_type NOT IN ('formula.changed','variable.changed')) NOT VALID",
  );
  await request(
    path + "/formulas",
    owner,
    503,
    "PUT",
    command({
      name: "Total",
      expression: "99",
      field_id: total,
      expected_version: table.version,
    }),
  );
  assert.deepEqual(await request(path, owner), expected);
  await request(
    path + "/variables/" + global.id,
    owner,
    503,
    "PATCH",
    command({ name: "Rate", value: "9", expected_version: global.version }),
  );
  assert.equal(
    (await request(path + "/records/" + record.id, owner)).values[total],
    "0.333333333333333333",
  );
  assert.equal(sql("SELECT count(*) FROM metadata.audit_events"), counts);
  sql("ALTER TABLE metadata.outbox DROP CONSTRAINT formula_reject");
  await request(
    path + "/variables/" + global.id,
    owner,
    409,
    "PATCH",
    command({ name: "Rate", value: "5", expected_version: 99 }),
  );
  await request(
    path + "/variables",
    owner,
    400,
    "POST",
    command({ scope: "global", kind: "decimal", name: "Bad", value: 0.1 }),
  );
  // Reader/editor access follows the same table policy; configuration mutations require schema permission.
  await grant(table.id, viewer.id, ["table_read"]);
  await grant(table.id, editor.id, ["table_read", "table_write"]);
  assert.equal(
    (await request(path + "/records/" + record.id, view.token)).values[total],
    "0.333333333333333333",
  );
  await request(path + "/variables", view.token);
  assert.equal((await request(trace, view.token)).formulas[0].field_id, double);
  await request(
    path + "/variables",
    edit.token,
    403,
    "POST",
    command({ scope: "table", kind: "decimal", name: "Denied", value: "1" }),
  );
  await request(
    path + "/formulas",
    view.token,
    403,
    "PUT",
    command({
      name: "Denied",
      expression: "1",
      expected_version: table.version,
    }),
  );
  const otherDataset = await request(
    root + "/datasets",
    owner,
    201,
    "POST",
    command({ name: "Other dataset" }),
  );
  const sibling = await request(
    root + "/tables",
    owner,
    201,
    "POST",
    command({ name: "Same dataset" }),
  );
  const other = await request(
    root + "/tables",
    owner,
    201,
    "POST",
    command({ name: "Other dataset table", dataset_id: otherDataset.id }),
  );
  const sameVars = await request(
    `${root}/tables/${sibling.id}/variables`,
    owner,
  );
  assert(sameVars.some((v) => v.id === dataset.id));
  assert(!sameVars.some((v) => v.id === local.id));
  const otherVars = await request(
    `${root}/tables/${other.id}/variables`,
    owner,
  );
  assert(otherVars.some((v) => v.id === global.id));
  assert(!otherVars.some((v) => v.id === dataset.id));
  await request(
    `${root}/tables/${other.id}/variables/${local.id}`,
    owner,
    404,
    "PATCH",
    command({ name: "Steal", value: "1", expected_version: local.version }),
  );
  const scoped = await issue(
    (await request("/me", owner)).principal_id,
    ["table_read", "table_schema"],
    [table.id],
  );
  await request(
    path + "/variables/" + global.id,
    scoped.token,
    403,
    "PATCH",
    command({ name: "Rate", value: "8", expected_version: global.version }),
  );
  const p = await request(
    `${root}/tables/${other.id}/formulas/preview`,
    owner,
    200,
    "POST",
    { expression: "$dataset.{Rate}" },
  );
  assert.equal(p.valid, false);
  const overflow = await request(
    path + "/formulas/preview",
    owner,
    200,
    "POST",
    { expression: "99999999999999999999 * 2", record_id: record.id },
  );
  assert.equal(overflow.error, "numeric_overflow");
  assert.equal(overflow.value, null);
  await (
    await import("./organization-checks.mjs")
  ).organizationChecks({
    root,
    owner,
    request,
    command,
    sibling,
    otherDataset,
    view,
    grant,
    viewer,
    ws,
    sql,
    scoped,
  });
  const restartExpected = (await request(path + "/records/" + record.id, owner))
    .values;
  return async () => {
    assert.deepEqual(
      (await request(path + "/records/" + record.id, owner)).values,
      restartExpected,
    );
    assert(
      (await request(path, owner)).fields
        .find((f) => f.id === total)
        .formula.expression.includes("$global.{Rate}"),
    );
  };
}
