// Submit synthetic agent frames only in the isolated identity harness.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export async function stagingChecks({
  request,
  owner,
  path,
  sourceId,
  sql,
  tick,
  transport,
  offer,
  restartGateway,
}) {
  const plan = {
    connector: "postgresql",
    table: { schema: "public", table: "staging_fixture" },
    columns: [
      { name: "id", data_type: "int8", nullable: false, primary_key: true },
      { name: "label", data_type: "text", nullable: true, primary_key: false },
    ],
    incremental: false,
  };
  const post = (url, body) =>
    request(url, owner, 200, "POST", { request_id: randomUUID(), ...body });
  const table = await post(path + "/mirrors", {
    name: "Batch verification",
    source_id: sourceId,
    source_table: plan.table,
    columns: plan.columns.map((source) => ({ name: source.name, source })),
  });
  const url = path + "/tables/" + table.id;
  const state = async (run) =>
    (await request(url + "/sync/runs", owner)).find((r) => r.id === run);
  const published = async () =>
    (await request(url, owner)).mirror.published_run_id;
  const stored = (run) =>
    sql(`SELECT (SELECT count(*) FROM metadata.sync_attempts WHERE run_id='${run}'),
    (SELECT count(*) FROM metadata.sync_batches WHERE run_id='${run}'),
    (SELECT count(*) FROM metadata.sync_staging WHERE run_id='${run}')`);
  const begin = {
    kind: "begin",
    plan,
    captured_at: "2026-12-30T12:00:00Z",
    source_snapshot: "fixture",
  };
  const batch = (sequence, rows) => ({
    kind: "batch",
    sequence,
    rows,
    unchanged: [],
  });
  const finish = (batches, records) => ({
    kind: "finish",
    batches,
    rows: records.length,
    row_bytes: Buffer.byteLength(JSON.stringify(records)),
  });
  const claim = () =>
    transport("poll", { protocol_version: 2 }, "agent", 200, {
      headers: {
        "content-type": "application/json",
        "arcavin-snapshot-transfer": "1",
        "arcavin-postgres-snapshots": "1",
      },
    });
  async function prepare(token = owner) {
    await claim();
    const { id: run_id } = await request(url + "/sync", token, 200, "POST", {
      request_id: randomUUID(),
    });
    // Inject the fixture plan only here. Keep the API feature flag off for this test.
    sql(
      `UPDATE metadata.sync_runs SET transfer_plan='${JSON.stringify(plan)}' WHERE id='${run_id}' AND state='queued'`,
    );
    tick();
    const current = await state(run_id);
    assert.equal(current.state, "extracting", current.error);
    assert.equal((await offer("1")).snapshot, undefined);
    return assignment(run_id);
  }
  async function assignment(run_id) {
    const { snapshot } = await claim();
    const { attempt_id, lease_token } = snapshot.open;
    assert.equal(snapshot.open.run_id, run_id);
    assert.deepEqual(snapshot.open.message, { kind: "open", plan });
    assert.equal((await claim()).snapshot, undefined);
    const send = (
      message,
      status = 200,
      overrides = {},
      name = "agent",
      discardResponse = false,
    ) =>
      transport(
        "transfer",
        { version: 1, run_id, attempt_id, lease_token, message, ...overrides },
        name,
        status,
        { discardResponse },
      );
    return {
      run_id,
      send,
      lose: (message) => send(message, 200, {}, "agent", true),
    };
  }
  const { run_id, send, lose } = await prepare();
  const rows = [
    { id: "1", label: "é\n" },
    { id: "2", label: null },
    { id: "3", label: "" },
  ];
  const first = batch(0, rows.slice(0, 2)),
    second = batch(1, rows.slice(2)),
    done = finish(2, rows);
  await send(first, 409);
  await send(begin, 404, {}, "wrong");
  await send(begin, 409, { attempt_id: randomUUID() });
  await send(begin, 409, { lease_token: randomUUID() });
  await send(
    { ...begin, plan: { ...plan, columns: plan.columns.slice(0, 1) } },
    400,
  );
  await send(begin);
  await send(begin);
  await send({ ...begin, source_snapshot: "changed" }, 409);
  await send(second, 409);
  await send(batch(0, [rows[0], rows[0]]), 409);
  assert.equal(stored(run_id), "1|0|0");
  await lose(first);
  restartGateway();
  await delay(350);
  const ack = await send(first);
  assert.deepEqual(ack.message, { kind: "ack", sequence: 0 });
  await send(batch(0, [rows[0]]), 409);
  await send(batch(1, [rows[2], rows[0]]), 409);
  await send(done, 409);
  assert.equal(stored(run_id), "1|1|2");
  tick();
  assert.equal((await state(run_id)).state, "extracting");
  assert.equal((await request(url, owner)).fields.length, 0);
  await Promise.all([send(second), send(second)]);
  await send({ ...done, row_bytes: done.row_bytes + 1 }, 409);
  await send({ ...done, rows: 4 }, 409);
  assert.equal(stored(run_id), "1|2|3");
  await lose(done);
  await send(done);
  await send({ ...done, row_bytes: done.row_bytes + 1 }, 409);
  await send(second, 409);
  assert.equal((await state(run_id)).state, "staged");
  tick();
  assert.equal(await published(), run_id);
  await send(done);
  assert.equal(stored(run_id), "0|0|0");
  assert.equal((await request(url + "/records", owner)).records.length, 3);
  for (const outcome of ["abort", "expiry"]) {
    const next = await prepare();
    await next.send(begin);
    await next.send(first);
    if (outcome === "abort")
      await next.send({ kind: "abort", code: "source_unavailable" });
    else {
      sql(
        `UPDATE metadata.sync_runs SET expires_at=now()-interval '1 second' WHERE id='${next.run_id}'`,
      );
      await next.send(second, 409);
      tick();
    }
    assert.equal((await state(next.run_id)).state, "failed");
    await next.send(second, 409);
    assert.equal(stored(next.run_id), "0|0|0");
    assert.equal(await published(), run_id);
  }
  // Inject a lost receipt and its dependent rows. Finish must not accept the gap.
  const broken = await prepare();
  await broken.send(begin);
  await broken.send(first);
  await broken.send(second);
  sql(
    `DELETE FROM metadata.sync_batches WHERE run_id='${broken.run_id}' AND sequence=0`,
  );
  await broken.send(done, 409);
  await broken.send({ kind: "abort", code: "source_unavailable" });
  assert.equal(stored(broken.run_id), "0|0|0");

  // Expire the inactivity lease without moving the hard run deadline.
  const idle = (id) =>
    sql(`UPDATE metadata.sync_attempts SET dispatched_at=now()-interval '31 seconds',
    last_progress_at=CASE WHEN begin_hash IS NOT NULL THEN now()-interval '31 seconds' END WHERE run_id='${id}'`);
  const checkpoint = () =>
    sql(`SELECT md5(string_agg(row_to_json(m)::text,',' ORDER BY record_id))
    FROM metadata.mirror_records m WHERE table_id='${table.id}'`);
  const previous = checkpoint();
  const lost = await prepare();
  const deadline = () =>
    sql(`SELECT expires_at FROM metadata.sync_runs WHERE id='${lost.run_id}'`);
  const originalDeadline = deadline();
  await lost.send(begin);
  await lost.send(first);
  const progress = () =>
    sql(
      `SELECT last_progress_at FROM metadata.sync_attempts WHERE run_id='${lost.run_id}'`,
    );
  const progressBeforeReplay = progress();
  await lost.send(first);
  assert.equal(progress(), progressBeforeReplay);
  idle(lost.run_id);
  await lost.send(second, 409);
  tick();
  assert.equal(stored(lost.run_id), "1|0|0");
  const replacement = await assignment(lost.run_id);
  await lost.send(begin, 409);
  await lost.send(first, 409);
  await lost.send(done, 409);
  await replacement.send({ ...begin, source_snapshot: "fresh" });
  await replacement.send(first);
  idle(lost.run_id);
  tick();
  // Leave the final assignment unacknowledged, as with a lost poll response.
  await assignment(lost.run_id);
  assert.equal(deadline(), originalDeadline);
  idle(lost.run_id);
  tick();
  assert.equal((await state(lost.run_id)).error, "transfer_attempts_exhausted");
  assert.equal(stored(lost.run_id), "0|0|0");
  assert.equal(checkpoint(), previous);
  assert.equal(await published(), run_id);

  // A missing staged row after Finish cannot become a disappearance on restart.
  const damaged = await prepare();
  for (const msg of [begin, first, second, done]) await damaged.send(msg);
  sql(
    `DELETE FROM metadata.sync_staging WHERE run_id='${damaged.run_id}' AND sequence=1`,
  );
  tick();
  assert.equal((await state(damaged.run_id)).error, "snapshot_rejected");
  assert.equal(stored(damaged.run_id), "0|0|0");
  assert.equal(checkpoint(), previous);
  assert.equal(await published(), run_id);

  const me = await request("/me", owner);
  for (const complete of [false, true]) {
    const token = await request(path + "/tokens", owner, 201, "POST", {
      principal_id: me.principal_id,
      scopes: ["workspace_manage", "table_read", "table_schema"],
      table_ids: null,
      label: "Recovery access " + randomUUID().slice(0, 8),
      expires_in_hours: 1,
    });
    const withdrawn = await prepare(token.token);
    await withdrawn.send(begin);
    await withdrawn.send(first);
    if (complete) {
      await withdrawn.send(second);
      await withdrawn.send(done);
    }
    await request(path + "/tokens/" + token.id, owner, 204, "DELETE");
    await withdrawn.send(complete ? done : second, 401);
    tick();
    assert.equal(
      (await state(withdrawn.run_id)).error,
      "authorization_changed",
    );
    assert.equal(stored(withdrawn.run_id), "0|0|0");
    assert.equal(checkpoint(), previous);
    assert.equal(await published(), run_id);
  }
  console.log(
    "Lost acknowledgements, stale lease rejection, attempt exhaustion, incomplete staging and withdrawn access passed.",
  );

  // Fill both cumulative budgets exactly with individually bounded messages.
  const large = await prepare();
  await large.send(begin);
  const counter = `metadata.sync_attempts WHERE run_id='${large.run_id}'`;
  sql(
    `UPDATE metadata.sync_attempts SET staging_bytes=15475712 WHERE run_id='${large.run_id}'`,
  );
  await large.send(first, 409);
  assert.equal(sql(`SELECT next_sequence FROM ${counter}`), "0");
  sql(
    `UPDATE metadata.sync_attempts SET staging_bytes=0 WHERE run_id='${large.run_id}'`,
  );
  const records = Array.from({ length: 10002 }, (_, i) => ({
    id: String(i + 1),
    label: "",
  }));
  const empty = Buffer.byteLength(JSON.stringify(records));
  const payload = 10000000 - empty;
  records.forEach((r, i) => {
    r.label = "x".repeat(
      Math.floor(payload / records.length) +
        Number(i < payload % records.length),
    );
  });
  const complete = finish(26, records);
  assert.equal(complete.row_bytes, 10000000);
  for (let i = 0; i < 25; i++)
    await large.send(batch(i, records.slice(i * 400, i * 400 + 400)));
  const last = records.slice(-2);
  await large.send(
    batch(25, [
      ...last.map((r) => ({ ...r, label: "" })),
      { id: "10003", label: "" },
    ]),
    409,
  );
  await large.send(
    batch(25, [last[0], { ...last[1], label: last[1].label + "x" }]),
    409,
  );
  assert.equal(stored(large.run_id), "1|25|10000");
  await large.send(batch(25, last));
  await large.send(complete);
  assert.equal(stored(large.run_id), "1|26|10002");
  assert.equal((await state(large.run_id)).state, "staged");
  assert.equal(await published(), run_id);
  // Cancel before publication. Large connector extraction is a later milestone.
  await request(url + "/sync", owner, 200, "PATCH", {
    request_id: randomUUID(),
    enabled: false,
    interval_minutes: null,
    expected_version: (await request(url, owner)).mirror.version,
  });
  assert.equal((await state(large.run_id)).state, "cancelled");
  assert.equal(stored(large.run_id), "0|0|0");
  assert.equal(await published(), run_id);
  console.log(
    "10,002 rows and 10,000,000 encoded bytes staged across 26 batches. Cancellation cleaned up.",
  );
  console.log(
    "Durable batch replay, fencing, completion, publication and cleanup passed.",
  );
}
