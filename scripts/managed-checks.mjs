import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
export async function managedChecks({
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
  const root = `/workspaces/${ws}/tables`;
  const command = (body = {}) => ({ request_id: randomUUID(), ...body });
  const input = command({ name: "Services" });
  const [table, duplicate] = await Promise.all([
    request(root, owner, 201, "POST", input),
    request(root, owner, 201, "POST", input),
  ]);
  assert.deepEqual(table, duplicate);
  assert.equal(
    sql(`SELECT count(*) FROM metadata.catalog_tables WHERE id='${table.id}'`),
    "1",
  );
  await request(root, owner, 409, "POST", { ...input, name: "Changed retry" });
  await request(
    root,
    edit.token,
    403,
    "POST",
    command({ name: "Denied schema" }),
  );
  await request(root, null, 401, "POST", command({ name: "Denied anonymous" }));
  const path = `${root}/${table.id}`;
  let current = table;
  const fields = {};
  for (const [kind, name, options] of [
    ["text", "Name", []],
    ["decimal", "Amount", []],
    ["checkbox", "Active", []],
    ["single_select", "Status", ["Planned", "Ready"]],
    ["uuid", "External ID", []],
  ]) {
    const body = command({
      name,
      kind,
      options,
      expected_version: current.version,
    });
    current = await request(path + "/fields", owner, 201, "POST", body);
    assert.deepEqual(
      await request(path + "/fields", owner, 201, "POST", body),
      current,
    );
    fields[kind] = current.fields.at(-1).id;
  }
  assert.equal(
    sql(
      `SELECT count(*) FROM information_schema.columns WHERE table_schema='workspace' AND table_name='t_${table.id.replaceAll("-", "")}'`,
    ),
    "7",
  );
  await request(
    path + "/fields",
    owner,
    409,
    "POST",
    command({ name: "Name", kind: "text", expected_version: current.version }),
  );
  await request(
    path + "/fields",
    owner,
    400,
    "POST",
    command({
      name: "Bad options",
      kind: "single_select",
      options: ["duplicate", "duplicate"],
      expected_version: current.version,
    }),
  );
  await request(
    path + "/fields",
    owner,
    400,
    "POST",
    command({
      name: "Formula",
      kind: "formula",
      expected_version: current.version,
    }),
  );
  await request(
    path + "/fields",
    owner,
    409,
    "POST",
    command({ name: "Stale", kind: "text", expected_version: 1 }),
  );
  await request(path + "/records", edit.token, 404);
  await grant(table.id, editor.id, ["table_read", "table_write"]);
  await grant(table.id, viewer.id, ["table_read"]);
  await request(
    path + "/fields",
    edit.token,
    403,
    "POST",
    command({
      name: "Escalated",
      kind: "text",
      expected_version: current.version,
    }),
  );
  const exact = "9007199254740993.123456789012345678";
  const external = randomUUID();
  const values = {
    [fields.text]: "First service",
    [fields.decimal]: exact,
    [fields.checkbox]: false,
    [fields.single_select]: "Ready",
    [fields.uuid]: external,
  };
  const create = command({ values });
  const record = await request(
    path + "/records",
    edit.token,
    201,
    "POST",
    create,
  );
  assert.equal(record.revision, 1);
  assert.deepEqual(record.values, values);
  assert.deepEqual(
    await request(path + "/records", edit.token, 201, "POST", create),
    record,
  );
  assert.deepEqual(
    await request(path + "/records/" + record.id, view.token),
    record,
  );
  assert.equal(
    sql(
      `SELECT f_${fields.decimal.replaceAll("-", "")}::text FROM workspace.t_${table.id.replaceAll("-", "")} WHERE id='${record.id}'`,
    ),
    exact,
  );
  await request(
    path + "/records",
    view.token,
    403,
    "POST",
    command({ values }),
  );
  await request(
    path + "/records/" + record.id,
    view.token,
    403,
    "PATCH",
    command({ expected_revision: 1, values: { [fields.text]: "Denied" } }),
  );
  await request(
    path + "/records/" + record.id,
    view.token,
    403,
    "DELETE",
    command({ expected_revision: 1 }),
  );
  for (const bad of [
    1.1,
    "NaN",
    "1e4",
    "100000000000000000000",
    "0.0000000000000000001",
  ])
    await request(
      path + "/records",
      owner,
      400,
      "POST",
      command({ values: { [fields.decimal]: bad } }),
    );
  for (const invalid of [
    { [fields.checkbox]: "false" },
    { [fields.single_select]: "Missing" },
    { [fields.uuid]: "not-a-uuid" },
    { [randomUUID()]: "foreign field" },
    { [fields.text]: "x\0y" },
  ])
    await request(
      path + "/records",
      owner,
      400,
      "POST",
      command({ values: invalid }),
    );
  await request(path + "/records?limit=0", owner, 400);
  await request(path + "/records?after=invalid", owner, 400);
  const nullRecord = await request(
    path + "/records",
    owner,
    201,
    "POST",
    command({
      values: {
        [fields.text]: "",
        [fields.decimal]: "-000.00",
        [fields.checkbox]: null,
      },
    }),
  );
  assert.equal(nullRecord.values[fields.text], "");
  assert.equal(nullRecord.values[fields.decimal], "0");
  assert.equal(nullRecord.values[fields.checkbox], null);
  assert.equal(nullRecord.values[fields.uuid], null);
  const empty = await request(
    path + "/records",
    owner,
    201,
    "POST",
    command({ values: {} }),
  );
  assert(Object.values(empty.values).every((v) => v === null));
  const page1 = await request(path + "/records?limit=2", owner);
  assert.equal(page1.records.length, 2);
  assert(page1.next_cursor);
  const page2 = await request(
    path + "/records?limit=2&after=" + page1.next_cursor,
    owner,
  );
  assert.equal(page2.records.length, 1);
  assert.equal(page2.next_cursor, null);
  assert.equal(
    new Set([...page1.records, ...page2.records].map((r) => r.id)).size,
    3,
  );
  const update = command({
    expected_revision: 1,
    values: { [fields.text]: "Updated" },
  });
  const updated = await request(
    path + "/records/" + record.id,
    edit.token,
    200,
    "PATCH",
    update,
  );
  assert.equal(updated.revision, 2);
  assert.equal(updated.values[fields.decimal], exact);
  assert.deepEqual(
    await request(
      path + "/records/" + record.id,
      edit.token,
      200,
      "PATCH",
      update,
    ),
    updated,
  );
  const concurrent = await Promise.all(
    ["A", "B"].map((name) =>
      request(
        path + "/records/" + record.id,
        edit.token,
        [200, 409],
        "PATCH",
        command({ expected_revision: 2, values: { [fields.text]: name } }),
      ),
    ),
  );
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409]);
  await request(
    path + "/records/" + record.id,
    owner,
    409,
    "DELETE",
    command({ expected_revision: 1 }),
  );
  current = await request(
    path,
    owner,
    200,
    "PATCH",
    command({ name: "Services renamed", expected_version: current.version }),
  );
  current = await request(
    path + "/fields/" + fields.decimal,
    owner,
    200,
    "PATCH",
    command({ name: "Exact cost", expected_version: current.version }),
  );
  assert.equal(
    current.fields.find((f) => f.name === "Exact cost").id,
    fields.decimal,
  );
  current = await request(
    path + "/fields",
    owner,
    201,
    "POST",
    command({
      name: 'Safe "); DROP SCHEMA workspace; --',
      kind: "text",
      expected_version: current.version,
    }),
  );
  assert.equal(
    (await request(path + "/records/" + record.id, owner)).values[
      current.fields.at(-1).id
    ],
    null,
  );
  // Force event failure and verify metadata, physical DDL, records and receipts roll back together.
  const before = {
    audit: sql("SELECT count(*) FROM metadata.audit_events"),
    receipts: sql("SELECT count(*) FROM metadata.command_receipts"),
    columns: sql(
      `SELECT count(*) FROM information_schema.columns WHERE table_schema='workspace' AND table_name='t_${table.id.replaceAll("-", "")}'`,
    ),
  };
  sql(
    "ALTER TABLE metadata.outbox ADD CONSTRAINT managed_test_failure CHECK(event_type NOT IN ('record.created','field.created','table.created')) NOT VALID",
  );
  const retry = command({ values: { [fields.text]: "Retry after failure" } });
  await request(path + "/records", owner, 503, "POST", retry);
  await request(
    path + "/fields",
    owner,
    503,
    "POST",
    command({
      name: "Rolled back",
      kind: "text",
      expected_version: current.version,
    }),
  );
  await request(
    root,
    owner,
    503,
    "POST",
    command({ name: "Rolled back table" }),
  );
  assert.equal(sql("SELECT count(*) FROM metadata.audit_events"), before.audit);
  assert.equal(
    sql("SELECT count(*) FROM metadata.command_receipts"),
    before.receipts,
  );
  assert.equal(
    sql(
      `SELECT count(*) FROM information_schema.columns WHERE table_schema='workspace' AND table_name='t_${table.id.replaceAll("-", "")}'`,
    ),
    before.columns,
  );
  assert.equal((await request(path, owner)).version, current.version);
  assert.equal(
    sql(
      "SELECT count(*) FROM metadata.catalog_tables WHERE name='Rolled back table'",
    ),
    "0",
  );
  sql("ALTER TABLE metadata.outbox DROP CONSTRAINT managed_test_failure");
  const recovered = await request(path + "/records", owner, 201, "POST", retry);
  assert.deepEqual(
    await request(path + "/records", owner, 201, "POST", retry),
    recovered,
  );
  const comments = path + "/records/" + empty.id + "/comments";
  const note = command({ body: "Review this record" });
  const comment = await request(comments, owner, 200, "POST", note);
  assert.equal(await request(comments, owner, 200, "POST", note), comment);
  const saved = await request(comments, owner);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].body, note.body);
  await request(comments, owner, 400, "POST", command({ body: "  " }));
  await request(
    comments,
    view.token,
    [403, 404],
    "POST",
    command({ body: "Denied" }),
  );
  const erase = command({ expected_revision: 1 });
  await request(path + "/records/" + empty.id, owner, 200, "DELETE", erase);
  await request(path + "/records/" + empty.id, owner, 200, "DELETE", erase);
  await request(path + "/records/" + empty.id, owner, 404);
  await request(comments, owner, 404);
  assert.equal(
    sql(
      `SELECT count(*) FROM metadata.record_comments WHERE record_id='${empty.id}'`,
    ),
    "0",
  );
  const scoped = await issue(
    editor.id,
    ["workspace_read", "table_read", "table_write"],
    [table.id],
  );
  await request(path + "/records", scoped.token);
  const other = await request(
    root,
    owner,
    201,
    "POST",
    command({ name: "Other managed table" }),
  );
  await request(`${root}/${other.id}/records`, scoped.token, 404);
  await request(
    `/workspaces/${randomUUID()}/tables/${table.id}/records`,
    owner,
    404,
  );
  await request(`${root}/${other.id}/records/${record.id}`, owner, 404);
  await grant(table.id, editor.id, []);
  await request(path + "/records", edit.token, 404);
  // Receipts cannot bypass newly revoked table permissions.
  await request(path + "/records", edit.token, 404, "POST", create);
  assert.equal(
    sql(
      "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='metadata' AND p.proname LIKE 'provision_managed_%' AND p.prosecdef AND pg_get_userbyid(p.proowner)='arcavin_migrator'",
    ),
    "2",
  );
  assert.equal(
    sql(
      "SELECT has_function_privilege('public','metadata.provision_managed_table(uuid)','EXECUTE')",
    ),
    "f",
  );
  assert.equal(
    sql("SELECT has_schema_privilege('arcavin_app','workspace','CREATE')"),
    "f",
  );
  assert.equal(
    sql(
      "SELECT count(*) FROM metadata.audit_events a FULL JOIN metadata.outbox o USING(id) WHERE a.id IS NULL OR o.id IS NULL",
    ),
    "0",
  );
  // Exercise the full supported width, including PostgreSQL's function-argument boundary.
  await (
    await import("./grid-checks.mjs")
  ).gridChecks(request, root, owner, command);
  let wide = other;
  for (let index = 0; index < 100; index++)
    wide = await request(
      `${root}/${wide.id}/fields`,
      owner,
      201,
      "POST",
      command({
        name: `Column ${index + 1}`,
        kind: "text",
        expected_version: wide.version,
      }),
    );
  await request(
    `${root}/${wide.id}/fields`,
    owner,
    400,
    "POST",
    command({ name: "Too many", kind: "text", expected_version: wide.version }),
  );
  await (
    await import("./batch-checks.mjs")
  ).batchChecks({
    request,
    owner,
    path,
    fields,
    version: (await request(path, owner)).version,
    sql,
  });
  await (
    await import("./validation-checks.mjs")
  ).validationChecks(request, root, owner, command, edit.token);
  await (
    await import("./default-checks.mjs")
  ).defaultChecks(request, root, owner, command, edit.token);
  await request(path + "/records/export", edit.token, 404);
  await request(
    path + "/records/batch",
    edit.token,
    404,
    "POST",
    command({
      expected_version: current.version,
      change: { operation: "create", rows: [{ [fields.text]: "Denied" }] },
    }),
  );
  const wideRecord = await request(
    `${root}/${wide.id}/records`,
    owner,
    201,
    "POST",
    command({ values: {} }),
  );
  assert.equal(Object.keys(wideRecord.values).length, 100);
  assert.equal(
    Object.keys(
      (await request(`${root}/${wide.id}/records/${wideRecord.id}`, owner))
        .values,
    ).length,
    100,
  );
  const archivePath = `/workspaces/${ws}/catalog/archive`;
  const imported = await request(
    root,
    owner,
    201,
    "POST",
    command({
      name: "Journal",
      setup: {
        mode: "import",
        names: ["Entry", "Total"],
        kinds: ["text", "decimal"],
        rows: [["First", "12.5"]],
      },
    }),
  );
  const cloned = await request(
    root,
    owner,
    201,
    "POST",
    command({
      name: "Journal copy",
      setup: {
        mode: "duplicate",
        source: imported.id,
        version: imported.version,
        settings: true,
        records: true,
        views: true,
      },
    }),
  );
  assert.equal(cloned.fields.length, 2);
  assert.notEqual(cloned.fields[0].id, imported.fields[0].id);
  assert.equal(
    (await request(root + "/" + cloned.id + "/records", owner)).records.length,
    1,
  );
  const changeCatalog = (id, expected_version, change, dataset = false) =>
    request(
      archivePath,
      owner,
      200,
      "POST",
      command({ id, expected_version, change, dataset }),
    );
  const archived = async (id) =>
    (await request(archivePath, owner)).find((item) => item.id === id);
  await changeCatalog(cloned.id, cloned.version, { action: "archive" });
  await changeCatalog(cloned.id, (await archived(cloned.id)).version, {
    action: "restore",
  });
  assert.equal(await archived(cloned.id), undefined);
  const viewPath = `/workspaces/${ws}/views`;
  await request(
    viewPath,
    owner,
    200,
    "POST",
    command({
      expected_version: 0,
      name: "First column",
      table_id: cloned.id,
      layout: { hidden: [cloned.fields[1].id] },
    }),
  );
  const folder = await request(
    `/workspaces/${ws}/datasets`,
    owner,
    201,
    "POST",
    command({ name: "Journal folder" }),
  );
  const copyWithViews = await request(
    root,
    owner,
    201,
    "POST",
    command({
      name: "Archive sample",
      dataset_id: folder.id,
      setup: {
        mode: "duplicate",
        source: cloned.id,
        version: (await request(root + "/" + cloned.id, owner)).version,
        views: true,
        records: false,
        settings: false,
      },
    }),
  );
  const visibleCopy = async () =>
    (await request(viewPath, owner)).find(
      (x) => x.table_id === copyWithViews.id,
    );
  assert.ok(await visibleCopy());
  await changeCatalog(
    folder.id,
    folder.version,
    { action: "describe", description: "A folder" },
    true,
  );
  await changeCatalog(
    folder.id,
    folder.version + 1,
    { action: "archive" },
    true,
  );
  assert.equal(await visibleCopy(), undefined);
  await changeCatalog(
    folder.id,
    (await archived(folder.id)).version,
    { action: "restore" },
    true,
  );
  assert.ok(await visibleCopy());
  await changeCatalog(
    folder.id,
    folder.version + 3,
    { action: "archive", destination: ws },
    true,
  );
  assert.equal(
    (await request(root, owner)).find((x) => x.id === copyWithViews.id)
      .dataset_id,
    ws,
  );
  await changeCatalog(
    folder.id,
    (await archived(folder.id)).version,
    { action: "purge", confirmation: folder.name },
    true,
  );
  await request(archivePath, view.token, 403);
  await request(
    root,
    owner,
    400,
    "POST",
    command({
      name: "Invalid import",
      setup: {
        mode: "import",
        names: ["Number"],
        kinds: ["decimal"],
        rows: [["21"], ["invalid"]],
      },
    }),
  );
  assert.equal(
    (await request(root, owner)).some((t) => t.name === "Invalid import"),
    false,
  );
  await changeCatalog(imported.id, imported.version, { action: "archive" });
  await request(
    archivePath,
    owner,
    409,
    "POST",
    command({
      id: imported.id,
      expected_version: (await archived(imported.id)).version,
      dataset: false,
      change: { action: "purge", confirmation: "wrong" },
    }),
  );
  await changeCatalog(imported.id, (await archived(imported.id)).version, {
    action: "purge",
    confirmation: imported.name,
  });
  assert.equal(await archived(imported.id), undefined);
  return async () => {
    const persisted = await request(path + "/records/" + record.id, owner);
    assert.equal(persisted.values[fields.decimal], exact);
    assert.equal(persisted.revision, 3);
    assert.equal((await request(path, owner)).name, "Services renamed");
  };
}
