import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

export async function scheduleOptions(context) {
  const {
    request,
    sql,
    owner,
    path,
    sourceId,
    sourceSql,
    view,
    agentId,
    runAgent,
  } = context;
  const { get, post, tick, start, staged, publish } = snapshotHarness(context);
  sourceSql(`CREATE TABLE large_items(id bigint PRIMARY KEY,amount integer NOT NULL,label text);
 INSERT INTO large_items SELECT i,i,repeat('x',100) FROM generate_series(1,10002) i;
 GRANT SELECT ON large_items TO arcavin_source_reader`);
  const create = (name, options = {}, status = 200) =>
    post(
      path + "/mirrors",
      {
        name,
        source_id: sourceId,
        source_table: { schema: "public", table: "large_items" },
        interval_minutes: 15,
        ...options,
      },
      status,
    );
  for (const schedule_transfer of ["unknown", null, 1])
    await create("Invalid size", { schedule_transfer }, 400);
  await create(
    "Manual only",
    { interval_minutes: null, schedule_transfer: "large" },
    400,
  );
  await create(
    "Missing baseline",
    { incremental: true, schedule_transfer: "large" },
    409,
  );
  const legacy = await create("Previous client");
  assert.equal(legacy.mirror.schedule_transfer, "standard");
  const previous = process.env.ARCAVIN_PREVIOUS_AGENT_IMAGE;
  if (previous) {
    sql(`UPDATE metadata.agents SET last_seen_at=NULL WHERE id='${agentId}'`);
    runAgent([], "agent", false, previous);
    await waitFor(
      () =>
        sql(
          `SELECT last_seen_at IS NOT NULL AND transfer_version IS NULL FROM metadata.agents WHERE id='${agentId}'`,
        ) === "t",
      "Previous agent did not poll",
    );
  } else {
    await context.poll();
  }
  const unsupported = await create(
    "Legacy agent",
    { schedule_transfer: "large" },
    409,
  );
  assert.match(unsupported.error.message, /recent agent poll/);
  if (previous) context.stopAgent();
  const connect = async () => {
    runAgent();
    await waitFor(
      () =>
        sql(
          `SELECT incremental_transfer FROM metadata.agents WHERE id='${agentId}'`,
        ) === "t",
      "Missing transfer offer",
    );
  };
  await connect();
  const table = await create("Large schedule", { schedule_transfer: "large" });
  const url = path + "/tables/" + table.id;
  const preview = () => get(url + "/sync/schedule");
  assert.equal((await preview()).large_full, "ready");
  assert.equal((await preview()).large_incremental, "baseline_required");
  await request(url + "/sync/schedule", view.token, 403);
  const current = async () => (await get(url)).mirror;
  const body = (version, options = {}) => ({
    request_id: randomUUID(),
    enabled: true,
    expected_version: version,
    interval_minutes: 30,
    ...options,
  });
  const patch = (payload, status = 200, token = owner) =>
    request(url + "/sync", token, status, "PATCH", payload);
  const check = async (expected) => {
    assert.deepEqual(await current(), expected);
    const entry = (await get(path + "/sync/health")).find(
      (row) => row.table_id === table.id,
    );
    assert.deepEqual(entry.mirror, expected);
  };
  const initial = table.mirror;
  assert.equal(initial.schedule_transfer, "large");
  assert.equal(initial.incremental, false);
  await check(initial);
  const v = initial.version;
  await patch(body(v), 403, view.token);
  await patch(
    body(v, { schedule_transfer: "large", interval_minutes: null }),
    400,
  );
  await patch(body(v, { schedule_transfer: null }), 400);
  await patch(body(v, { schedule_transfer: "automatic" }), 400);
  await patch(body(v, { incremental: true }), 409);
  await check(initial);
  // A pre-upgrade client changes only the interval and omits transfer size.
  const oldEdit = body(v);
  const saved = await patch(oldEdit);
  assert.equal(saved.version, v + 1);
  assert.equal(saved.schedule_transfer, "large");
  assert.equal(saved.interval_minutes, 30);
  assert.deepEqual(await patch(oldEdit), saved);
  await patch({ ...oldEdit, schedule_transfer: "standard" }, 409);
  await patch(body(v, { schedule_transfer: "standard" }), 409);
  await check(saved);
  // Saving the new option must never enqueue a standard fallback.
  sql(
    `UPDATE metadata.mirrors SET next_run_at=now()-interval '1 minute' WHERE table_id='${table.id}'`,
  );
  tick();
  assert.deepEqual(await get(url + "/sync/runs"), []);
  assert.equal((await current()).last_error, "schedule_transfer_disabled");
  context.stopAgent();
  const offer = (fields) =>
    sql(`UPDATE metadata.agents SET ${fields} WHERE id='${agentId}'`);
  offer("last_seen_at=now()-interval '31 seconds'");
  await patch(body(saved.version), 409);
  assert.equal((await preview()).large_full, "agent_unavailable");
  offer("last_seen_at=now(),snapshot_connectors='{}'");
  await patch(body(saved.version), 409);
  assert.equal((await preview()).large_full, "unsupported");
  await context.poll();
  await patch(body(saved.version), 409);
  const paused = await patch(body(saved.version, { enabled: false }));
  assert.equal(paused.schedule_transfer, "large");
  assert.equal(paused.next_run_at, null);
  await patch(body(paused.version), 409);
  await connect();
  const resumed = await patch(body(paused.version));
  assert.equal(resumed.schedule_transfer, "large");
  const first = await start(url);
  tick();
  await staged(url, first, 10002);
  await publish(url, first);
  assert.equal((await current()).schedule_transfer, "large");
  await publicationChecks(context, table.id, url, first, connect);
  context.stopAgent();
  offer("last_seen_at=now(),incremental_transfer=false");
  const noDelta = await patch(
    body(resumed.version, { incremental: true }),
    409,
  );
  assert.match(noDelta.error.message, /extraction support/);
  await connect();
  const delta = await patch(
    body(resumed.version, { incremental: true, schedule_transfer: "large" }),
  );
  assert.equal(delta.incremental, true);
  assert.equal(delta.schedule_transfer, "large");
  await check(delta);
  // A full-only offer must leave an incremental slot blocked without a fallback.
  context.stopAgent();
  offer("last_seen_at=now(),incremental_transfer=false");
  const history = await get(url + "/sync/runs");
  sql(
    `UPDATE metadata.mirrors SET next_run_at=now()-interval '1 minute' WHERE table_id='${table.id}'`,
  );
  tick(["ARCAVIN_LARGE_SCHEDULES=true", "ARCAVIN_POSTGRES_SNAPSHOTS=true"]);
  const blocked = await current();
  assert.equal(blocked.last_error, "schedule_agent_unavailable");
  assert.equal(blocked.schedule_check.blocked_reason, blocked.last_error);
  assert.equal(blocked.schedule_check.missed_intervals, 1);
  await check(blocked);
  assert.equal(blocked.published_run_id, delta.published_run_id);
  assert.equal((await get(url + "/sync/runs")).length, history.length);
  await connect();
  const standard = await patch(
    body(delta.version, { schedule_transfer: "standard" }),
  );
  assert.equal(standard.incremental, true);
  assert.equal(standard.schedule_transfer, "standard");
  assert.equal(standard.schedule_check, null);
  assert.equal(standard.last_error, null);
  const large = await patch(
    body(standard.version, { schedule_transfer: "large" }),
  );
  const manual = await patch(body(large.version, { interval_minutes: null }));
  assert.equal(manual.schedule_transfer, "standard");
  assert.equal(manual.incremental, true);
  assert.equal(manual.next_run_at, null);
  await check(manual);
  console.log(
    "Schedule size, legacy edits, replay, stale versions, baseline and manual reset passed.",
  );
}

// Stop the worker between dispatch and publication to exercise changing permissions.
async function publicationChecks(context, table, url, first, connect) {
  const { sql, stopAgent, poll, sourceId, agentId } = context;
  const { tick, staged, state, get } = snapshotHarness(context);
  const enabled = [
    "ARCAVIN_LARGE_SCHEDULES=true",
    "ARCAVIN_POSTGRES_SNAPSHOTS=true",
  ];
  const where = `WHERE table_id='${table}'`;
  const ownerToken = sql(`SELECT token_id FROM metadata.mirrors ${where}`);
  const stage = async () => {
    sql(
      `UPDATE metadata.mirrors SET next_run_at=now()-interval '1 minute' ${where}`,
    );
    tick(enabled);
    const [job] = await get(url + "/sync/runs");
    assert(job.scheduled && job.progress.large_transfer && !job.incremental);
    const run = job.id;
    await staged(url, run, 10002);
    return run;
  };
  const reject = async (run, error, settings = enabled) => {
    tick(settings);
    const result = await state(url, run);
    assert.equal(result.state, "failed");
    assert.equal(result.error, error);
    const item = (await get(context.path + "/sync/health")).find(
      (h) => h.table_id === table,
    );
    assert.equal(item.latest_error, error);
    assert.equal(item.mirror.schedule_check.blocked_reason, null);
    assert.equal((await get(url)).mirror.published_run_id, first);
    assert.equal(
      sql(
        `SELECT count(*) FROM metadata.mirror_records ${where} AND last_seen_run_id='${first}'`,
      ),
      "10002",
    );
    assert.equal(
      sql(`SELECT count(*) FROM metadata.sync_staging WHERE run_id='${run}'`),
      "0",
    );
  };
  await reject(await stage(), "schedule_transfer_disabled", enabled.slice(1));
  await reject(
    await stage(),
    "schedule_transfer_disabled",
    enabled.slice(0, 1),
  );
  const old = await stage();
  stopAgent();
  if (process.env.ARCAVIN_PREVIOUS_AGENT_IMAGE) {
    context.runAgent(
      [],
      "agent",
      false,
      process.env.ARCAVIN_PREVIOUS_AGENT_IMAGE,
    );
    await waitFor(
      () =>
        sql(
          `SELECT transfer_version IS NULL FROM metadata.agents WHERE id='${agentId}'`,
        ) === "t",
      "Older agent failed to replace the offer",
    );
    stopAgent();
    console.log("Previous agent cleared the active offer before publication.");
  } else {
    await poll();
  }
  await reject(old, "schedule_agent_unavailable");
  await connect();
  const disabled = await stage();
  sql(`UPDATE metadata.sources SET enabled=false WHERE id='${sourceId}'`);
  await reject(disabled, "source_unavailable");
  sql(`UPDATE metadata.sources SET enabled=true WHERE id='${sourceId}'`);
  const rotated = await stage();
  sql(`UPDATE metadata.agents SET version=version+1 WHERE id='${agentId}'`);
  await reject(rotated, "definition_or_schema_changed");
  // Exercise the normal session-to-grant trigger in the disposable database.
  sql(`UPDATE metadata.access_tokens SET session_seen=now() WHERE id='${ownerToken}';
 UPDATE metadata.mirrors SET token_id=token_id ${where};
 UPDATE metadata.access_tokens SET session_seen=NULL WHERE id='${ownerToken}'`);
  const grant = sql(
    `SELECT id FROM metadata.access_tokens WHERE schedule_table='${table}' AND revoked_at IS NULL`,
  );
  assert.match(grant, /^[0-9a-f-]{36}$/);
  const revoked = await stage();
  sql(`UPDATE metadata.access_tokens SET revoked_at=now() WHERE id='${grant}'`);
  await reject(revoked, "authorization_changed");
  sql(`UPDATE metadata.access_tokens SET revoked_at=NULL WHERE id='${grant}'`);
  // Expire after the worker's initial check but before it commits. A sequence
  // survives rollback and proves publication reached the trigger.
  const expired = await stage();
  sql(`CREATE SEQUENCE public.expiry_probe;
 CREATE FUNCTION public.expire_grant() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
 BEGIN
 PERFORM nextval('public.expiry_probe');
 UPDATE metadata.access_tokens SET expires_at=clock_timestamp() WHERE id='${grant}';
 RETURN NEW;
 END $$;
 CREATE TRIGGER expire_grant AFTER UPDATE OF published_run_id ON metadata.mirrors
 FOR EACH ROW WHEN (NEW.published_run_id='${expired}') EXECUTE FUNCTION public.expire_grant()`);
  await reject(expired, "authorization_changed");
  assert.equal(sql("SELECT is_called FROM public.expiry_probe"), "t");
  const valid = await stage();
  tick(enabled);
  assert.equal((await state(url, valid)).state, "published");
  assert.equal((await get(url)).mirror.published_run_id, valid);
  console.log(
    "Scheduled publication gates, revoked grant, expiry rollback and recovery passed.",
  );
}
