import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function incrementalChecks(
  { sql },
  { parent, child, pages, url, edit, batch },
  { input, advance, report, post, get, root },
) {
  const endpoint = root + "/refresh";
  const physical = (id) => "workspace.t_" + id.replaceAll("-", "");
  const column = (id) => "f_" + id.replaceAll("-", "");
  const annotate = async (id) => {
    const table = await get(url(id));
    const updated = await post(
      url(id) + "/fields",
      {
        expected_version: table.version,
        name: "Local note",
        kind: "text",
        options: [],
      },
      201,
    );
    const note = updated.fields.find((f) => f.name === "Local note").id;
    const record = (await get(url(id) + "/records")).records[0];
    await post(
      url(id) + "/records/" + record.id,
      { expected_revision: record.revision, values: { [note]: "Keep" } },
      200,
      "PATCH",
    );
    return {
      id: record.id,
      check: () =>
        assert.equal(
          sql(
            `SELECT ${column(note)} FROM ${physical(id)} WHERE id='${record.id}'`,
          ),
          "Keep",
        ),
    };
  };
  const a = await annotate(parent),
    b = await annotate(child);
  const refresh = async (expected, mixed = false) => {
    const body = {
      ...input,
      use_saved_methods: true,
      request_id: randomUUID(),
    };
    const receipt = await post(endpoint, body);
    assert.deepEqual(await post(endpoint, body), receipt);
    await post(endpoint, { ...body, use_saved_methods: false }, 409);
    const runs = await advance("staged");
    for (const [index, run] of runs.entries()) {
      assert.equal(run.pair_run_id, receipt.pair_run_id);
      assert.equal(run.incremental, index === 1 || !mixed);
      assert.equal(
        receipt.members.find((m) => m.id === run.id).incremental,
        run.incremental,
      );
      assert.equal(
        sql(
          `SELECT (SELECT count(*) FROM metadata.sync_staging WHERE run_id=r.id),cardinality(unchanged_ids) FROM metadata.sync_runs r WHERE id='${run.id}'`,
        ),
        expected[index],
      );
    }
  };
  const finish = async (state = "published") => {
    const runs = await advance(state);
    a.check();
    b.check();
    for (const run of runs)
      assert.equal(
        sql(
          `SELECT (SELECT count(*) FROM metadata.sync_staging WHERE run_id=r.id)+cardinality(unchanged_ids) FROM metadata.sync_runs r WHERE id='${run.id}'`,
        ),
        "0",
      );
    return runs;
  };
  // A full parent transfers its row even when the incremental child sends only a key.
  await refresh(["1|0", "0|1"], true);
  assert.deepEqual(
    (await finish()).map((r) => r.unchanged_count),
    [1, 1],
  );
  await post(root, { change: { action: "unpair", ...input } });
  const settings = async (id) => (await get(url(id))).mirror;
  const changed = await post(
    url(parent) + "/sync",
    {
      enabled: true,
      expected_version: (await settings(parent)).version,
      incremental: true,
      interval_minutes: null,
    },
    200,
    "PATCH",
  );
  const pair = await post(root, {
    change: {
      action: "create",
      relationship_id: batch.relationship_ids[0],
      parent_version: changed.version,
      child_version: (await settings(child)).version,
      cadence: { mode: "manual" },
    },
  });
  input = { id: pair.id, expected_version: pair.version };
  edit(
    "INSERT INTO series VALUES(2,'South'); UPDATE volumes SET series_id=2 WHERE id=1;",
  );
  await refresh(["1|1", "1|0"]);
  assert.deepEqual(await report(), ["North", 1, 100]);
  assert.equal((await finish())[1].updated_count, 1);
  assert.deepEqual(await report(), ["South", 1, 100]);
  edit("DELETE FROM volumes WHERE id=1;");
  await refresh(["0|2", "0|0"]);
  assert.equal((await finish())[1].absent_count, 1);
  const present = () =>
    sql(
      `SELECT present FROM metadata.mirror_records WHERE table_id='${child}' AND record_id='${b.id}'`,
    );
  assert.equal(present(), "f");
  edit("INSERT INTO volumes VALUES(1,2,100);");
  await refresh(["0|2", "1|0"]);
  assert.equal((await finish())[1].updated_count, 1);
  assert.equal(present(), "t");
  const checkpoint = () =>
    sql(
      `SELECT m.table_id,m.published_run_id,m.published_at,m.captured_at,to_jsonb(r) FROM metadata.mirrors m JOIN metadata.mirror_records r USING(table_id) WHERE m.table_id IN ('${parent}','${child}') ORDER BY m.table_id,r.record_id`,
    );
  const previous = checkpoint();
  edit(
    "UPDATE series SET title='West' WHERE id=2; UPDATE volumes SET pages=120;",
  );
  await refresh(["1|1", "1|0"]);
  const localEdit = (value) =>
    sql(
      `UPDATE ${physical(child)} SET ${column(pages)}=${value} WHERE id='${b.id}'`,
    );
  localEdit(999);
  const failed = await finish("failed");
  assert(failed.every((r) => r.error === "warehouse_conflict"));
  assert.deepEqual(
    failed.map((r) => r.conflict_record_id),
    [null, b.id],
  );
  assert.equal(checkpoint(), previous);
  assert.deepEqual(await report(), ["South", 1, 999]);
  localEdit(100);
  await refresh(["1|1", "1|0"]);
  await finish();
  assert.deepEqual(await report(), ["West", 1, 120]);
  await refresh(["0|2", "0|1"]);
  assert.deepEqual(
    (await finish()).map((r) => r.unchanged_count),
    [2, 1],
  );
  console.log(
    "Paired mixed and incremental refresh, relinking, return, conflict and retry passed.",
  );
}
