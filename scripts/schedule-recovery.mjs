import assert from "node:assert/strict";
import {
  snapshotHarness,
  publishedChecks,
  waitFor,
} from "./snapshot-harness.mjs";
import { recoveryChecks } from "./snapshot-recovery.mjs";

export async function recoverySchedule(ctx) {
  const {
    request,
    owner,
    sql,
    path,
    sourceId,
    sourceSql,
    agentId,
    transport,
    runAgent,
    rotate,
  } = ctx;
  assert.match(ctx.db, /^arcavin_identity_test_[a-f0-9]+$/);
  const harness = snapshotHarness({
    ...ctx,
    workerSettings: [
      "ARCAVIN_LARGE_SCHEDULES=true",
      "ARCAVIN_POSTGRES_SNAPSHOTS=true",
    ],
  });
  const { get, post, tick, state, staged, publish } = harness;
  sourceSql(`CREATE TABLE large_items(id bigint PRIMARY KEY, amount integer NOT NULL, label text);
 INSERT INTO large_items SELECT i,i,repeat('x',100) FROM generate_series(1,10002) i;
 GRANT SELECT ON large_items TO arcavin_source_reader`);
  const launch = async (role) => {
    runAgent([], role);
    await waitFor(
      () =>
        sql(
          `SELECT incremental_transfer FROM metadata.agents WHERE id='${agentId}'`,
        ) === "t",
      "Missing agent offer",
    );
  };
  await launch("agent");
  const { id } = await post(path + "/mirrors", {
    name: "Scheduled recovery",
    source_id: sourceId,
    source_table: { schema: "public", table: "large_items" },
    incremental: false,
    schedule_transfer: "large",
    interval_minutes: 15,
  });
  const large = path + "/tables/" + id;
  const info = async () => (await get(large)).mirror;
  const configure = async (enabled, incremental = false) =>
    post(
      large + "/sync",
      {
        expected_version: (await info()).version,
        enabled,
        incremental,
        schedule_transfer: "large",
        interval_minutes: 15,
      },
      200,
      "PATCH",
    );
  const due = async (incremental = false) => {
    sql(
      `UPDATE metadata.mirrors SET next_run_at=clock_timestamp()-interval '1 minute' WHERE table_id='${id}'`,
    );
    tick();
    const [job] = await get(large + "/sync/runs");
    assert(job.scheduled && job.progress.large_transfer);
    assert.equal(job.incremental, incremental);
    assert(
      ["extracting", "staged"].includes(job.state),
      job.error ?? job.state,
    );
    return job.id;
  };
  const first = await due();
  await staged(large, first, 10002);
  await publish(large, first);
  const checks = await publishedChecks({ ...ctx, post, get, large });
  await configure(true, true);
  sourceSql("UPDATE large_items SET amount=amount+1 WHERE id IN(1,10002)");
  await recoveryChecks({
    ...ctx,
    ...harness,
    ...checks,
    large,
    first,
    waitFor,
    scheduledStart: () => due(true),
  });

  // The capture test leaves the agent stopped. Use authenticated partial frames
  // to control exactly when a receipt, attempt or identity becomes stale.
  const poll = (role = "agent") =>
    transport("poll", { protocol_version: 2 }, role, 200, {
      headers: {
        "content-type": "application/json",
        "arcavin-snapshot-transfer": "1",
        "arcavin-postgres-snapshots": "1",
        "arcavin-incremental-transfer": "1",
      },
    });
  await poll();
  await configure(true);
  const prior = await info();
  const fingerprint = () =>
    sql(`SELECT md5(string_agg(row_to_json(w)::text||row_to_json(m)::text,',' ORDER BY w.id))
 FROM workspace.t_${id.replaceAll("-", "")} w JOIN metadata.mirror_records m ON w.id=m.record_id WHERE m.table_id='${id}'`);
  const original = fingerprint();
  const stored = (run) =>
    sql(`SELECT (SELECT count(*) FROM metadata.sync_attempts WHERE run_id='${run}'),
 (SELECT count(*) FROM metadata.sync_batches WHERE run_id='${run}'),
 (SELECT count(*) FROM metadata.sync_staging WHERE run_id='${run}')`);
  async function unchanged(run, status, reason) {
    const job = await state(large, run);
    assert.equal(job.state, status);
    assert.equal(job.error, reason);
    assert.equal(stored(run), "0|0|0");
    const current = await info();
    assert.equal(current.published_run_id, prior.published_run_id);
    assert.equal(current.published_at, prior.published_at);
    assert.equal(current.captured_at, prior.captured_at);
    assert.equal(fingerprint(), original);
    assert.deepEqual(await checks.all(), [10002, 50025006]);
    assert.equal(
      sql(
        `SELECT count(*) FROM metadata.audit_events WHERE event_type='table.sync_published' AND data->>'run_id'='${run}'`,
      ),
      "0",
    );
  }
  async function partial(run, role = "agent") {
    const { open } = (await poll(role)).snapshot;
    assert.equal(open.run_id, run);
    const { plan } = open.message;
    const send = (message, status = 200, identity = role) =>
      transport("transfer", { ...open, message }, identity, status);
    await send({
      kind: "begin",
      plan,
      captured_at: new Date().toISOString(),
      source_snapshot: "partial",
    });
    const batch = (sequence) => ({
      kind: "batch",
      sequence,
      rows: [{ id: String(sequence + 1), amount: "42", label: "partial" }],
      unchanged: [],
    });
    await send(batch(0));
    assert.equal(stored(run), "1|1|1");
    return (status, identity) => send(batch(1), status, identity);
  }
  const lost = await due();
  const late = await partial(lost);
  const deadline = () =>
    sql(`SELECT expires_at FROM metadata.sync_runs WHERE id='${lost}'`);
  const limit = deadline();
  sql(
    `UPDATE metadata.sync_attempts SET dispatched_at=now()-interval '32 seconds',last_progress_at=now()-interval '31 seconds' WHERE run_id='${lost}'`,
  );
  await late(409);
  tick();
  assert.equal(deadline(), limit);
  assert.equal(stored(lost), "1|0|0");
  const retry = await partial(lost);
  await late(409);
  assert.equal(stored(lost), "1|1|1");
  sql(
    `UPDATE metadata.sync_runs SET expires_at=clock_timestamp()-interval '1 second' WHERE id='${lost}'`,
  );
  await retry(409);
  tick();
  await retry(409);
  await unchanged(lost, "failed", "run_expired");

  const cancelled = await due();
  const afterCancel = await partial(cancelled);
  await post(large + "/sync/cancel", { run_id: cancelled });
  await afterCancel(409);
  await unchanged(cancelled, "cancelled", "owner_cancelled");

  const paused = await due();
  const afterPause = await partial(paused);
  await configure(false);
  await afterPause(401);
  tick();
  assert.equal((await info()).next_run_at, null);
  await unchanged(paused, "cancelled", "configuration_changed");
  await configure(true);
  await afterPause(409);
  console.log(
    "Expired attempt, deadline, owner cancellation, pause and late frames passed.",
  );

  const rotated = await due();
  const afterRotation = await partial(rotated);
  const next = (await info()).next_run_at;
  await rotate();
  await afterRotation(404);
  await afterRotation(409, "replacement");
  await unchanged(rotated, "cancelled", "agent_rotated");
  assert.equal((await info()).next_run_at, next);
  assert(next);
  assert.equal(
    sql(`SELECT count(*) FROM metadata.audit_events e JOIN metadata.outbox o USING(id)
 WHERE e.event_type='table.sync_cancelled' AND e.data->>'run_id'='${rotated}'`),
    "1",
  );
  sourceSql("UPDATE large_items SET amount=amount+1 WHERE id=3");
  await launch("replacement");
  const later = await due();
  await staged(large, later, 10002);
  await unchanged(rotated, "cancelled", "agent_rotated");
  const final = await publish(large, later);
  assert.equal(final.updated_count, 1);
  assert.equal(final.unchanged_count, 10001);
  assert.equal(
    sourceSql("SELECT count(*),sum(amount) FROM large_items"),
    "10002|50025007",
  );
  assert.deepEqual(await checks.all(), [10002, 50025007]);
  assert.equal(stored(later), "0|0|0");
  assert.equal((await info()).last_error, null);
  assert.equal(
    sql(
      `SELECT f_${checks.note.replaceAll("-", "")} FROM workspace.t_${id.replaceAll("-", "")} WHERE id='${checks.record.id}'`,
    ),
    "Edited after capture",
  );
  console.log(
    "Rotation cleared staging. A later scheduled publication matched the source and retained the note.",
  );

  // Revocation after the finish receipt must also release the scheduled slot.
  await configure(true, true);
  sourceSql("UPDATE large_items SET amount=amount+1 WHERE id=4");
  const revoked = await due(true);
  await staged(large, revoked, 10002);
  const beforeRevoke = fingerprint();
  await request(path + "/agents/" + agentId, owner, 200, "DELETE");
  assert.equal(stored(revoked), "0|0|0");
  tick();
  const result = await state(large, revoked);
  assert.equal(result.state, "cancelled");
  assert.equal(result.error, "agent_revoked");
  assert.equal((await info()).published_run_id, later);
  assert.equal(fingerprint(), beforeRevoke);
  assert.deepEqual(await checks.all(), [10002, 50025007]);
  console.log(
    "Revocation discarded the completed incremental staging without publishing.",
  );
}
