import assert from "node:assert/strict";

export async function incrementalSchedule(
  ctx,
  harness,
  checks,
  connector,
  source,
  url,
) {
  const { path, sql, request, owner } = ctx;
  const { get, post, tick, start, staged, publish } = harness;
  const mirror = await get(url);
  const id = mirror.id;
  const config = await post(
    url + "/sync",
    {
      expected_version: mirror.mirror.version,
      enabled: true,
      interval_minutes: 15,
      schedule_transfer: "large",
      incremental: true,
    },
    200,
    "PATCH",
  );
  assert(config.incremental && config.schedule_transfer === "large");

  // Link to the key that disappears and returns. Keep the local annotation too.
  const parent = await post(
    path + "/tables",
    { name: connector + " groups" },
    201,
  );
  const group = await post(
    path + "/tables/" + parent.id + "/records",
    { values: {} },
    201,
  );
  const occurrence = async (table) =>
    (
      await post(path + "/occurrences", {
        name: table.name,
        table_id: table.id,
        x: 0,
        y: 0,
      })
    ).id;
  const relationship = await post(path + "/relationships", {
    name: connector + " membership",
    kind: "platform",
    child_field: null,
    parent_occurrence: await occurrence(parent),
    child_occurrence: await occurrence(mirror),
    expected_parent_version: parent.version,
    expected_child_version: mirror.version,
  });
  const relation = path + "/relationships/" + relationship.id;
  const physical = "workspace.t_" + id.replaceAll("-", "");
  const key = "f_" + checks.field("id").replaceAll("-", "");
  const linked = sql(`SELECT id FROM ${physical} WHERE ${key}=10002`);
  await post(relation + "/links", {
    parent_record: group.id,
    child_record: linked,
  });
  async function verifyLink(present) {
    const { records } = await request(relation + "/query", owner, 200, "POST", {
      record_id: group.id,
      direction: "children",
    });
    assert.deepEqual(
      records.map((r) => [r.id, r.source.present]),
      [[linked, present]],
    );
    checks.checkNote();
  }
  await verifyLink(true);

  const history = () => get(url + "/sync/runs");
  async function due(blocked = false) {
    const before = await history();
    const where = `WHERE table_id='${id}'`;
    sql(
      `UPDATE metadata.mirrors SET next_run_at=now()-interval '1 minute' ${where}`,
    );
    const slot = sql(`SELECT next_run_at FROM metadata.mirrors ${where}`);
    tick();
    assert.equal(
      sql(
        `SELECT next_run_at>now() AND next_run_at='${slot}'::timestamptz+interval '15 minutes' FROM metadata.mirrors ${where}`,
      ),
      "t",
    );
    const after = await history();
    if (blocked) {
      assert.deepEqual(
        after.map((r) => r.id),
        before.map((r) => r.id),
      );
      return;
    }
    assert.equal(after.length, before.length + 1);
    const job = after[0];
    assert(job.scheduled && job.incremental && job.progress.large_transfer);
    assert.equal(
      sql(
        `SELECT transfer_plan->>'incremental' FROM metadata.sync_runs WHERE id='${job.id}' AND agent_job_id IS NULL`,
      ),
      "true",
    );
    return job;
  }
  function keepRevisions(run, same) {
    const saved = "public.revisions_" + run.replaceAll("-", "");
    sql(`CREATE UNLOGGED TABLE ${saved} AS SELECT w.id,w.revision FROM ${physical} w
      JOIN metadata.sync_staging s ON w.id=s.record_id WHERE s.run_id='${run}' AND s.unchanged`);
    return () =>
      assert.equal(
        sql(
          `SELECT count(*) FROM ${saved} JOIN ${physical} USING(id,revision)`,
        ),
        String(same),
      );
  }
  async function invalidate() {
    const previous = (await get(url)).mirror.published_run_id;
    sql(`UPDATE metadata.sources SET version=version+1 WHERE id='${source}'`);
    await due(true);
    const current = (await get(url)).mirror;
    assert.equal(current.last_error, "schedule_baseline_required");
    assert.equal(current.published_run_id, previous);
    assert(current.incremental && current.schedule_transfer === "large");
    await verifyLink(true);
    const full = await start(url);
    tick();
    await staged(url, full, 10002);
    await publish(url, full);
    assert.equal((await get(url)).mirror.last_error, null);
  }
  return { due, verifyLink, keepRevisions, invalidate };
}
