import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import {
  snapshotHarness,
  publishedChecks,
  waitFor,
} from "./snapshot-harness.mjs";

export async function acceptanceChecks(context) {
  const { sql, sourceSql, sourceId, path, agentId, launch, stopAgent } =
    context;
  const { get, post, start, staged, publish, tick, state } =
    snapshotHarness(context);
  const previous = process.env.ARCAVIN_PREVIOUS_AGENT_IMAGE;
  assert(
    previous && previous !== "arcavin-dev-api",
    "Set ARCAVIN_PREVIOUS_AGENT_IMAGE to a local pre-transfer agent image",
  );
  sourceSql(`CREATE TABLE large_items(id bigint PRIMARY KEY, amount integer NOT NULL,label text);
 INSERT INTO large_items SELECT i,i,repeat('x',100) FROM generate_series(1,10002) i;
 CREATE TABLE wide_items AS SELECT * FROM large_items WHERE id<=35;
 ALTER TABLE wide_items ADD PRIMARY KEY(id);
 GRANT SELECT ON large_items,wide_items TO arcavin_source_reader`);
  const create = async (table) => {
    const m = await post(path + "/mirrors", {
      name: table,
      source_id: sourceId,
      source_table: { schema: "public", table },
      incremental: false,
      interval_minutes: 15,
    });
    return path + "/tables/" + m.id;
  };
  const large = await create("large_items"),
    small = await create("wide_items");
  async function schedule(url, expected) {
    const id = url.split("/").at(-1);
    sql(
      `UPDATE metadata.mirrors SET next_run_at=now()-interval '1 minute' WHERE table_id='${id}'`,
    );
    tick();
    const [job] = await get(url + "/sync/runs");
    assert(job.scheduled && !job.progress?.large_transfer);
    for (let i = 0; i < 25; i++) {
      tick();
      const run = await state(url, job.id);
      if (["published", "failed", "cancelled"].includes(run.state)) {
        assert.equal(run.state, expected, run.error ?? run.state);
        assert.equal(
          sql(
            `SELECT next_run_at>now() FROM metadata.mirrors WHERE table_id='${id}'`,
          ),
          "t",
        );
        console.log("Scheduled", run.state, run.error ?? run.record_count);
        return run;
      }
      await delay(150);
    }
    throw Error("Scheduled run did not finish");
  }
  const supports = () =>
    sql(
      `SELECT transfer_version IS NOT NULL FROM metadata.agents WHERE id='${agentId}'`,
    ) === "t";
  launch(previous);
  assert.equal((await schedule(small, "published")).inserted_count, 35);
  assert(!supports());
  // Reproduce publication before statistics include the new, larger mirror.
  sql("ANALYZE metadata.mirror_records; ANALYZE metadata.sync_staging");
  const refused = await post(large + "/sync", { transfer_version: 1 }, 409);
  assert.equal(refused.error.code, "unsupported_transfer");
  assert.deepEqual(await get(large + "/sync/runs"), []);
  stopAgent();
  launch();
  await waitFor(supports, "Candidate agent did not advertise transfers");
  const first = await start(large);
  tick();
  await staged(large, first, 10002);
  await publish(large, first);
  const { all, filtered, checkNote } = await publishedChecks({
    ...context,
    post,
    get,
    large,
  });
  const totals = () =>
    sourceSql(
      "SELECT count(*),sum(amount),count(*) FILTER(WHERE id<10002),sum(amount) FILTER(WHERE id<10002) FROM large_items",
    )
      .split("|")
      .map(Number);
  const baseline = totals();
  assert.deepEqual([...(await all()), ...(await filtered())], baseline);
  stopAgent();
  launch(previous);
  await waitFor(() => !supports(), "Old agent did not clear capability");
  sourceSql("UPDATE wide_items SET amount=amount+1 WHERE id=1");
  const refresh = await schedule(small, "published");
  assert.equal(refresh.updated_count, 1);
  assert.equal(refresh.unchanged_count, 34);
  assert.equal((await get(small)).mirror.published_run_id, refresh.id);
  sourceSql("UPDATE large_items SET amount=amount+1 WHERE id=1");
  const failed = await schedule(large, "failed");
  assert.equal(failed.error, "result_too_large");
  assert.equal((await get(large)).mirror.published_run_id, first);
  assert.deepEqual([...(await all()), ...(await filtered())], baseline);
  checkNote();
  assert.equal(sql("SELECT count(*) FROM metadata.sync_staging"), "0");
  stopAgent();
  launch();
  await waitFor(supports, "Agent did not recover");
  const retry = await post(large + "/sync", {
    transfer_version: 1,
    transfer_incremental: true,
  });
  tick();
  await staged(large, retry.id, 10002);
  const result = await publish(large, retry.id);
  assert.equal(result.updated_count, 1);
  assert.equal(result.unchanged_count, 10001);
  assert.deepEqual([...(await all()), ...(await filtered())], totals());
  checkNote();
  console.log(
    "Restored agent reconciled full and filtered reports",
    baseline,
    totals(),
  );
}
