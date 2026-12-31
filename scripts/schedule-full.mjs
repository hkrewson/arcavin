import assert from "node:assert/strict";
import { fixture } from "./schedule-baseline.mjs";
import {
  snapshotHarness,
  publishedChecks,
  waitFor,
} from "./snapshot-harness.mjs";

export async function scheduleFull(ctx) {
  const { sql, agentId, runAgent, stopAgent, path } = ctx;
  const { post, get, state, tick } = snapshotHarness(ctx);
  const settings = [
    "ARCAVIN_LARGE_SCHEDULES=true",
    "ARCAVIN_POSTGRES_SNAPSHOTS=true",
    "ARCAVIN_MYSQL_SNAPSHOTS=true",
    "ARCAVIN_SQLITE_SNAPSHOTS=true",
  ];
  for (const connector of ["postgresql", "mysql", "sqlite"]) {
    const source = fixture(ctx, connector);
    const source_id =
      connector === "postgresql"
        ? ctx.sourceId
        : await ctx.request(path + "/sources", ctx.owner, 200, "POST", {
            connector,
            agent_id: agentId,
            local_name: connector,
            name: connector,
          });
    const table = { schema: source.schema, table: "large_items" };
    runAgent();
    await waitFor(
      () =>
        sql(`SELECT transfer_version=1 AND '${connector}'=ANY(snapshot_connectors)
      AND last_seen_at>now()-interval '10 seconds' FROM metadata.agents WHERE id='${agentId}'`) ===
        "t",
      "Missing connector offer",
    );
    const { id } = await post(path + "/mirrors", {
      name: connector + " scheduled full",
      source_id,
      source_table: table,
      interval_minutes: 15,
      schedule_transfer: "large",
      incremental: false,
    });
    const url = path + "/tables/" + id;
    const where = `WHERE table_id='${id}'`;
    const due = () => {
      sql(
        `UPDATE metadata.mirrors SET next_run_at=now()-interval '31 minutes' ${where}`,
      );
      return sql(`SELECT next_run_at FROM metadata.mirrors ${where}`);
    };
    const checkNext = (slot) =>
      assert.equal(
        sql(
          `SELECT next_run_at>now() AND next_run_at='${slot}'::timestamptz+interval '45 minutes' FROM metadata.mirrors ${where}`,
        ),
        "t",
      );
    const runs = () => get(url + "/sync/runs");
    async function refresh(previous) {
      // Inspect the committed plan before a new agent process claims the lease.
      stopAgent();
      const slot = due();
      tick(settings);
      const history = await runs();
      assert.equal(history.length, previous ? 2 : 1);
      const job = history[0];
      assert(job.scheduled && job.progress.large_transfer && !job.incremental);
      assert.equal(job.state, "extracting");
      const plan = JSON.parse(
        sql(
          `SELECT transfer_plan FROM metadata.sync_runs WHERE id='${job.id}' AND agent_job_id IS NULL`,
        ),
      );
      assert.equal(plan.connector, connector);
      assert.deepEqual(plan.table, table);
      assert.equal(plan.incremental, false);
      assert.equal(plan.columns.length, previous ? 2 : 0);
      checkNext(slot);
      runAgent();
      await waitFor(async () => {
        const current = await state(url, job.id);
        assert(
          !["failed", "cancelled"].includes(current.state),
          current.error ?? current.state,
        );
        return current.state === "staged";
      }, "Scheduled transfer did not stage");
      assert.equal((await get(url)).mirror.published_run_id ?? null, previous);
      tick(settings);
      const final = await state(url, job.id);
      assert.equal(final.state, "published", final.error ?? final.state);
      assert.equal(final.record_count, 10002);
      assert.equal(final.inserted_count, previous ? 0 : 10002);
      assert.equal(final.updated_count, previous ? 1 : 0);
      assert.equal(final.unchanged_count, previous ? 10001 : 0);
      const mirror = (await get(url)).mirror;
      assert.equal(mirror.published_run_id, job.id);
      assert.equal(mirror.last_error, null);
      checkNext(slot);
      assert.equal(
        sql(
          `SELECT count(*) FROM metadata.mirror_records ${where} AND present AND last_seen_run_id='${job.id}'`,
        ),
        "10002",
      );
      assert.equal(
        sql(
          "SELECT (SELECT count(*) FROM metadata.sync_attempts)+(SELECT count(*) FROM metadata.sync_batches)+(SELECT count(*) FROM metadata.sync_staging)",
        ),
        "0",
      );
      return job.id;
    }
    const first = await refresh(null);
    const { field, all, filtered, checkNote } = await publishedChecks({
      ...ctx,
      post,
      get,
      large: url,
    });
    const keys = () =>
      sql(
        `SELECT md5(string_agg(f_${field("id").replaceAll("-", "")}::text||':'||id::text,',' ORDER BY id)) FROM workspace.t_${id.replaceAll("-", "")}`,
      );
    const originalKeys = keys();
    const reconcile = async (expected) => {
      assert.deepEqual(source.totals(), expected);
      assert.deepEqual([...(await all()), ...(await filtered())], expected);
      assert.equal(keys(), originalKeys);
      checkNote();
    };
    await reconcile([10002, 50025003, 10001, 50015001]);
    source.edit("UPDATE large_items SET amount=amount+1 WHERE id=1");
    const blocked = due();
    tick(settings.slice(1));
    checkNext(blocked);
    assert.equal((await runs()).length, 1);
    const mirror = (await get(url)).mirror;
    assert.equal(mirror.last_error, "schedule_transfer_disabled");
    assert.equal(mirror.published_run_id, first);
    assert.deepEqual(await all(), [10002, 50025003]);
    assert.notEqual(await refresh(first), first);
    await reconcile([10002, 50025004, 10001, 50015002]);
    stopAgent();
    console.log(
      connector,
      "two scheduled full publications, blocked slot, cadence, stable keys, annotations and totals passed",
    );
  }
}
