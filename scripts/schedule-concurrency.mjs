import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

const execute = promisify(execFile);

// Hold the source row until the contenders actually reach the database.
// This avoids relying on container start order or arbitrary sleeps.
async function race({ db, sql, sourceId }, compete) {
  const gate = spawn("docker", [
    "compose",
    "exec",
    "-T",
    "database",
    "psql",
    "-XqAt",
    "-U",
    "arcavin_bootstrap",
    "-d",
    db,
    "-v",
    "ON_ERROR_STOP=1",
  ]);
  let output = "";
  gate.stdout.on("data", (chunk) => (output += chunk));
  const finished = new Promise((resolve) => gate.on("close", resolve));
  gate.stdin.write(`BEGIN; SET LOCAL idle_in_transaction_session_timeout='12s';
 SELECT 'held' FROM metadata.sources WHERE id='${sourceId}' FOR UPDATE;\n`);
  const pending = [];
  const waiters = async (count) =>
    waitFor(
      () =>
        Number(
          sql(`SELECT count(*) FROM pg_stat_activity
 WHERE datname=current_database() AND wait_event_type='Lock'
 AND query LIKE 'SELECT version FROM metadata.sources%'`),
        ) >= count,
      "Contenders did not reach the source lock",
    );
  const start = (promise) => {
    pending.push(promise);
    promise.catch(() => {});
  };
  try {
    await waitFor(() => output.includes("held"), "Source lock unavailable");
    await compete(start, waiters);
  } finally {
    gate.stdin.end("COMMIT;\n");
    assert.equal(await finished, 0);
    await Promise.all(pending);
  }
}

export async function scheduleConcurrency(ctx) {
  const {
    sql,
    path,
    sourceSql,
    sourceId,
    peerSource,
    transport,
    launch,
    stopAgent,
  } = ctx;
  const { post, get, tick, workerArgs, state, staged } = snapshotHarness({
    ...ctx,
    workerSettings: [
      "ARCAVIN_LARGE_SCHEDULES=true",
      "ARCAVIN_POSTGRES_SNAPSHOTS=true",
    ],
  });
  const worker = () => execute("docker", workerArgs(), { timeout: 20000 });
  sourceSql(`CREATE TABLE large_items(id bigint PRIMARY KEY, amount integer NOT NULL,label text);
 INSERT INTO large_items SELECT i,i,repeat('x',100) FROM generate_series(1,10002) i;
 GRANT SELECT ON large_items TO arcavin_source_reader`);
  const offer = () =>
    transport("poll", { protocol_version: 2 }, "agent", 200, {
      headers: {
        "content-type": "application/json",
        "arcavin-snapshot-transfer": "1",
        "arcavin-postgres-snapshots": "1",
        "arcavin-incremental-transfer": "1",
      },
    });
  await offer();
  const create = async (name, small = false) => {
    const { id } = await post(path + "/mirrors", {
      name,
      source_id: small ? peerSource : sourceId,
      source_table: {
        schema: "public",
        table: small ? "inventory" : "large_items",
      },
      interval_minutes: 15,
      schedule_transfer: small ? "standard" : "large",
      incremental: false,
    });
    const url = path + "/tables/" + id;
    const where = `WHERE table_id='${id}'`;
    const next = () => sql(`SELECT next_run_at FROM metadata.mirrors ${where}`);
    return {
      id,
      url,
      next,
      history: () => get(url + "/sync/runs"),
      info: async () => (await get(url)).mirror,
      due(minutes) {
        sql(
          `UPDATE metadata.mirrors SET next_run_at=clock_timestamp()-make_interval(mins=>${minutes}) ${where}`,
        );
        const slot = next();
        return () =>
          assert.equal(
            sql(
              `SELECT next_run_at>now() AND next_run_at='${slot}'::timestamptz+make_interval(mins=>${15 * (1 + Math.floor(minutes / 15))}) FROM metadata.mirrors ${where}`,
            ),
            "t",
          );
      },
    };
  };
  const a = await create("First large"),
    b = await create("Waiting large"),
    small = await create("Small", true);
  const active = () =>
    sql(
      "SELECT count(*) FROM metadata.sync_runs WHERE scheduled AND transfer_plan IS NOT NULL AND state IN ('queued','extracting','staged')",
    );
  const checkA = a.due(1441),
    checkB = b.due(61),
    waiting = b.next();
  // Both workers see the overdue slot. The second yields, and the overlapping
  // manual command must conflict once the first commits its reservation.
  await race(ctx, async (start, waiters) => {
    start(worker());
    await waiters(1);
    start(post(a.url + "/sync", { transfer_version: 1 }, 409));
    await waiters(2);
    await worker();
  });
  const [first] = await a.history();
  assert(
    first.scheduled &&
      first.progress.large_transfer &&
      first.state === "extracting",
  );
  checkA();
  const check = (await a.info()).schedule_check;
  assert.equal(check.missed_intervals, 96);
  assert.equal(check.blocked_reason, null);
  assert.equal((await b.info()).schedule_check, null);
  assert.equal(active(), "1");
  const admission = (run) =>
    assert.equal(
      sql(`SELECT count(*) FROM metadata.audit_events e JOIN metadata.sync_runs r
 ON e.data->>'run_id'=r.id::text WHERE e.event_type='table.sync_requested' AND r.id='${run}'
 AND (e.data->>'queue_delay_ms')::bigint=floor(extract(epoch FROM r.created_at-(e.data->>'due_at')::timestamptz)*1000)
 AND (e.data->>'queue_delay_ms')::bigint>120000 AND r.expires_at=r.created_at+interval '120 seconds'`),
      "1",
    );
  admission(first.id);
  // The first agent has advertised support but has not claimed the attempt.
  // A separate agent must publish a standard mirror before that claim.
  launch("peer");
  const checkSmall = small.due(31);
  for (let i = 0; i < 16; i++) {
    tick();
    assert.equal(active(), "1");
    if ((await small.info()).published_run_id) break;
  }
  const [tiny] = await small.history();
  assert(tiny.scheduled && !tiny.progress.large_transfer);
  assert.equal(tiny.state, "published", tiny.error);
  assert.equal(tiny.record_count, 3);
  checkSmall();
  assert.equal((await state(a.url, first.id)).state, "extracting");
  assert.equal(b.next(), waiting);
  assert.deepEqual(await b.history(), []);
  assert.equal(
    sql(
      "SELECT count(*) FROM metadata.sync_attempts WHERE dispatched_at IS NULL",
    ),
    "1",
  );
  console.log(
    "One large run admitted, manual conflict, standard publication during agent delay passed.",
  );

  launch("agent");
  await staged(a.url, first.id, 10002);
  stopAgent();
  await offer();
  // Move the next slot into the past while this publication is still active.
  const checkSpanned = a.due(31);
  await race(ctx, async (start, waiters) => {
    start(worker());
    await waiters(1);
    await worker();
  });
  checkSpanned();
  assert.deepEqual((await a.info()).schedule_check, {
    ...check,
    missed_intervals: 99,
  });
  assert.equal((await a.info()).published_run_id, first.id);
  assert.equal(active(), "0");
  await Promise.all([worker(), worker()]);
  const [second] = await b.history();
  assert(second.scheduled && second.progress.large_transfer);
  checkB();
  admission(second.id);
  launch("agent");
  await staged(b.url, second.id, 10002);
  await Promise.all([worker(), worker()]);
  assert.equal((await b.info()).published_run_id, second.id);
  for (let i = 0; i < 3; i++) tick();
  for (const mirror of [a, b, small]) {
    const jobs = await mirror.history();
    assert.equal(jobs.length, 1);
    assert.equal(
      sql(
        `SELECT count(*) FROM metadata.audit_events e JOIN metadata.outbox o USING(id) WHERE e.event_type='table.sync_published' AND e.data->>'run_id'='${jobs[0].id}'`,
      ),
      "1",
    );
  }
  console.log(
    "Competing publishers, cadence after missed intervals and bounded backlog passed.",
  );

  stopAgent();
  await offer();
  // A terminal run must release capacity without replaying the slots it occupied.
  for (const outcome of ["cancelled", "failed"]) {
    a.due(16);
    tick();
    const [job] = await a.history();
    assert.equal(job.state, "extracting");
    const next = a.due(31);
    if (outcome === "cancelled") {
      await post(a.url + "/sync/cancel", { run_id: job.id });
    } else {
      sql(
        `UPDATE metadata.sync_runs SET expires_at=clock_timestamp()-interval '1 second' WHERE id='${job.id}'`,
      );
      tick();
      assert.equal((await state(a.url, job.id)).error, "run_expired");
    }
    assert.equal((await state(a.url, job.id)).state, outcome);
    next();
    tick();
    assert.equal(active(), "0");
    assert.equal((await a.info()).published_run_id, first.id);
  }
  const prior = await a.info();
  a.due(16);
  // An edit can commit while admission is waiting on the source. The stale
  // worker must leave the new definition and the last publication alone.
  await race(ctx, async (start, waiters) => {
    start(worker());
    await waiters(1);
    await post(
      a.url + "/sync",
      { enabled: false, expected_version: prior.version, interval_minutes: 15 },
      200,
      "PATCH",
    );
  });
  const paused = await a.info();
  assert(!paused.enabled && paused.next_run_at === null);
  assert.equal(paused.published_run_id, first.id);
  assert.equal((await a.history()).length, 3);

  // Reverse the source lock order. An accepted manual run retains the due
  // slot and an interval edit fences it before the delayed agent returns.
  b.due(16);
  const before = b.next();
  await race(ctx, async (start, waiters) => {
    start(post(b.url + "/sync", { transfer_version: 1 }));
    await waiters(1);
    start(worker());
    await waiters(2);
  });
  const [manual] = await b.history();
  assert(!manual.scheduled && manual.progress.large_transfer);
  assert.equal(b.next(), before);
  assert.equal((await b.history()).length, 2);
  const edited = await post(
    b.url + "/sync",
    {
      enabled: true,
      expected_version: (await b.info()).version,
      interval_minutes: 30,
    },
    200,
    "PATCH",
  );
  assert.equal((await state(b.url, manual.id)).state, "cancelled");
  launch("agent");
  await Promise.all([worker(), worker()]);
  const current = await b.info();
  assert.equal(current.published_run_id, second.id);
  assert.equal(current.next_run_at, edited.next_run_at);
  assert.equal((await b.history()).length, 2);
  assert.equal(
    sql(`SELECT (SELECT count(*) FROM metadata.sync_attempts)+(SELECT count(*) FROM metadata.sync_batches)
 +(SELECT count(*) FROM metadata.sync_staging)+(SELECT count(*) FROM metadata.sync_runs WHERE state IN('queued','extracting','staged'))`),
    "0",
  );
  console.log(
    "Settings edit during admission, manual-first race and cleanup passed.",
  );
}
