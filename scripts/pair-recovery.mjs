import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

export async function recoveryChecks(ctx, { id, parent, child, url }) {
  const {
    sql,
    sourceSql,
    path,
    agent,
    docker,
    poll,
    transport,
    request,
    view,
  } = ctx;
  const { get, post, tick, workerArgs } = snapshotHarness({
    ...ctx,
    workerSettings: ["ARCAVIN_MIRROR_PAIRS=true"],
  });
  const root = path + "/sync/pairs",
    endpoint = root + "/cancel";
  const input = { id, expected_version: 2, use_saved_methods: true };
  const start = async () => (await post(root + "/refresh", input)).pair_run_id;
  const latest = async (table) => (await get(url(table) + "/sync/runs"))[0];
  const advance = async (pair, state) => {
    await waitFor(async () => {
      const runs = await Promise.all([parent, child].map(latest));
      assert(
        runs.every((r) => r.pair_run_id === pair && r.state === runs[0].state),
      );
      if (runs[0].state === state) return true;
      assert(
        ["queued", "extracting", "staged"].includes(runs[0].state),
        runs[0].error ?? runs[0].state,
      );
      tick();
    }, "Expected " + state);
  };
  const checkpoint = () =>
    sql(
      `SELECT m.table_id,m.published_run_id,m.published_at,m.captured_at,to_jsonb(r) FROM metadata.mirrors m JOIN metadata.mirror_records r USING(table_id) WHERE pair_id='${id}' ORDER BY m.table_id,r.record_id`,
    );
  const old = checkpoint();
  const terminal = (pair, state) => {
    const runs = `SELECT id FROM metadata.sync_runs WHERE pair_run_id='${pair}'`;
    assert.equal(
      sql(
        `SELECT count(*),count(*) FILTER(WHERE state='${state}' AND finished_at IS NOT NULL AND cardinality(unchanged_ids)=0) FROM metadata.sync_runs WHERE pair_run_id='${pair}'`,
      ),
      "2|2",
    );
    assert.equal(
      sql(
        `SELECT count(*) FROM metadata.sync_staging WHERE run_id IN (${runs})`,
      ),
      "0",
    );
    for (const ledger of ["audit_events", "outbox"]) {
      assert.equal(
        sql(
          `SELECT count(*),count(DISTINCT data->>'run_id') FILTER(WHERE event_type='table.sync_${state}') FROM metadata.${ledger} WHERE event_type IN ('table.sync_published','table.sync_failed','table.sync_cancelled') AND data->>'run_id' IN (SELECT id::text FROM (${runs}) r)`,
        ),
        "2|2",
      );
    }
    if (state !== "published") {
      assert.equal(checkpoint(), old);
      assert.equal(
        sql(
          `SELECT count(*) FROM metadata.agent_jobs j JOIN metadata.sync_runs r ON r.agent_job_id=j.id WHERE r.pair_run_id='${pair}' AND (j.status<>'cancelled' OR j.result IS NOT NULL OR j.lease_token IS NOT NULL OR j.lease_until IS NOT NULL)`,
        ),
        "0",
      );
    }
  };
  const cancel = async (pair) => {
    const body = { request_id: randomUUID(), pair_run_id: pair };
    const receipt = await post(endpoint, body);
    assert.equal(receipt.pair_run_id, pair);
    assert.equal(receipt.members.length, 2);
    assert(
      receipt.members.every(
        (r) => r.state === "cancelled" && r.error === "owner_cancelled",
      ),
    );
    assert.deepEqual(await post(endpoint, body), receipt);
    terminal(pair, "cancelled");
    return body;
  };
  const first = await start();
  await request(endpoint, view.token, 403, "POST", {
    request_id: randomUUID(),
    pair_run_id: first,
  });
  const cancelled = await cancel(first);
  docker("pause", agent);
  try {
    const running = await start();
    await post(endpoint, { pair_run_id: first }, 409);
    await post(endpoint, cancelled);
    await advance(running, "extracting");
    const task = (await poll()).task;
    const late = (task) =>
      transport(
        "complete",
        {
          protocol_version: 2,
          id: task.id,
          lease_token: task.lease_token,
          output: { kind: "error", code: "source_denied" },
        },
        "agent",
        409,
      );
    await cancel(running);
    await late(task);
    terminal(running, "cancelled");

    const timed = await start();
    await advance(timed, "extracting");
    const lost = (await poll()).task;
    sql(
      `UPDATE metadata.agent_jobs SET expires_at=now()-interval '1 second' WHERE id='${lost.id}'`,
    );
    tick();
    assert.equal((await latest(child)).error, "agent_timeout");
    terminal(timed, "failed");
    await late(lost);

    // A disconnected reader loses its lease. Only the new lease may finish.
    const disconnected = await start();
    await advance(disconnected, "extracting");
    const abandoned = (await poll()).task;
    sql(
      `UPDATE metadata.agent_jobs SET lease_until=now()-interval '1 second' WHERE id='${abandoned.id}'`,
    );
    const reclaimed = (await poll()).task;
    assert.equal(reclaimed.id, abandoned.id);
    assert.notEqual(reclaimed.lease_token, abandoned.lease_token);
    await late(abandoned);
    sql(
      `UPDATE metadata.agent_jobs SET lease_until=now()-interval '1 second' WHERE id='${reclaimed.id}'`,
    );
  } finally {
    docker("unpause", agent);
  }
  const resumed = (await latest(parent)).pair_run_id;
  await advance(resumed, "staged");
  // Failure to record a cancellation rolls back both cleanup and history.
  sql(
    "ALTER TABLE metadata.outbox ADD CONSTRAINT cancel_fault CHECK(event_type<>'mirror.pair_cancelled') NOT VALID",
  );
  await post(endpoint, { pair_run_id: resumed }, 503);
  sql("ALTER TABLE metadata.outbox DROP CONSTRAINT cancel_fault");
  assert.equal((await latest(parent)).state, "staged");
  assert.equal((await latest(child)).state, "staged");
  await cancel(resumed);

  sourceSql("UPDATE series SET title='South'; INSERT INTO volumes VALUES(2,1)");
  sql(
    `UPDATE metadata.mirror_pairs SET next_run_at=now()-interval '1 minute' WHERE id='${id}'`,
  );
  tick();
  const scheduled = await latest(parent);
  assert(scheduled.scheduled);
  await advance(scheduled.pair_run_id, "staged");
  const next = (await get(root)).pairs[0].next_run_at;
  await cancel(scheduled.pair_run_id);
  assert.equal((await get(root)).pairs[0].next_run_at, next);
  const expired = await start();
  await advance(expired, "staged");
  sql(
    `UPDATE metadata.sync_runs SET expires_at=now()-interval '1 second' WHERE pair_run_id='${expired}' AND table_id='${child}'`,
  );
  tick();
  assert.equal((await latest(parent)).error, "run_expired");
  terminal(expired, "failed");

  // Cross the deadline after the worker has already checked both members.
  const midCommit = await start();
  await advance(midCommit, "staged");
  sql(`CREATE FUNCTION public.expire_at_write() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN UPDATE metadata.sync_runs SET expires_at=clock_timestamp()
      WHERE id=NEW.published_run_id; RETURN NEW; END $$;
    CREATE TRIGGER expire_at_write AFTER UPDATE OF published_run_id ON metadata.mirrors
    FOR EACH ROW WHEN (NEW.table_id='${child}') EXECUTE FUNCTION public.expire_at_write()`);
  tick();
  sql("DROP TRIGGER expire_at_write ON metadata.mirrors");
  assert.equal((await latest(child)).error, "run_expired");
  terminal(midCommit, "failed");
  console.log(
    "Queued, leased and staged cancellation, late replies, disconnect, timeout and rollback passed.",
  );

  const retry = { ...input, request_id: randomUUID() };
  const receipt = await post(root + "/refresh", retry);
  const pair = receipt.pair_run_id;
  await advance(pair, "staged");
  const staged = () =>
    sql(
      `SELECT count(*) FROM metadata.sync_staging WHERE run_id IN (SELECT id FROM metadata.sync_runs WHERE pair_run_id='${pair}')`,
    );
  assert.equal(staged(), "2");
  await crashChecks(ctx, workerArgs(), receipt, checkpoint, old);
  await post(endpoint, { pair_run_id: pair }, 409);
  assert.deepEqual(await post(root + "/refresh", retry), receipt);
  tick();
  terminal(pair, "published");
  assert.equal((await latest(child)).inserted_count, 1);
  assert.equal((await latest(parent)).updated_count, 1);
  for (const run of receipt.members)
    assert.equal(
      (await get(url(run.table_id))).mirror.published_run_id,
      run.id,
    );
  assert.equal(
    sql(`SELECT count(*) FROM metadata.pair_runs WHERE pair_id='${id}'`),
    "8",
  );
  console.log(
    "Worker crashes on both sides of commit, retry and exactly one terminal event per member passed.",
  );
}

// Hold the first provisional write in the disposable database. Kill the worker
// and terminate its sleeping transaction so the server observes the lost client.
async function crashChecks({ sql, docker }, args, receipt, checkpoint, old) {
  const pair = receipt.pair_run_id;
  const launch = () => docker("run", "-d", ...args.slice(1, -1));
  sql(`CREATE FUNCTION public.pair_crash() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_sleep(10); RETURN NEW; END $$;
    CREATE TRIGGER pair_crash AFTER UPDATE OF published_run_id ON metadata.mirrors
    FOR EACH ROW WHEN (NEW.published_run_id='${receipt.members[0].id}') EXECUTE FUNCTION public.pair_crash()`);
  const backend =
    "SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND wait_event='PgSleep' AND query LIKE 'UPDATE metadata.mirrors SET published_run_id%'";
  const before = launch();
  try {
    await waitFor(() => Boolean(sql(backend)), "First publication barrier");
    assert.equal(checkpoint(), old);
  } finally {
    docker("kill", before);
    sql(`SELECT pg_terminate_backend(pid) FROM (${backend}) held`);
    sql("DROP TRIGGER pair_crash ON metadata.mirrors");
  }
  assert.equal(checkpoint(), old);
  assert.equal(
    sql(
      `SELECT count(*) FROM metadata.sync_runs WHERE state='staged' AND pair_run_id='${pair}'`,
    ),
    "2",
  );
  assert.equal(
    sql(
      `SELECT count(*) FROM metadata.sync_staging WHERE run_id IN (SELECT id FROM metadata.sync_runs WHERE pair_run_id='${pair}')`,
    ),
    "2",
  );
  const after = launch();
  try {
    await waitFor(
      () =>
        sql(
          `SELECT count(*) FROM metadata.sync_runs WHERE state='published' AND pair_run_id='${pair}'`,
        ) === "2",
      "Both publications committed",
    );
  } finally {
    docker("kill", after);
  }
}
