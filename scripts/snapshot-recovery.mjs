// Faults affect only the disposable agent and the current identity-test database.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

export async function recoveryChecks({
  large,
  original,
  record,
  note,
  field,
  all,
  first,
  post,
  get,
  start,
  state,
  staged,
  sql,
  db,
  sourceDb,
  sourceSql,
  waitFor,
  tick,
  runAgent,
  stopAgent,
  interrupt,
  workerArgs,
  scheduledStart,
}) {
  assert.match(db, /^arcavin_identity_test_[a-f0-9]+$/);
  let run = scheduledStart ? null : await start(large);
  const previous = async () => {
    assert.equal((await get(large)).mirror.published_run_id, first);
    assert.deepEqual(await all(), [10002, 50025003]);
  };
  const attempt = () =>
    sql(`SELECT attempt_id FROM metadata.sync_attempts WHERE run_id='${run}'`);
  if (interrupt) await interrupt(run);
  else {
    const writer = spawn(
      "docker",
      [
        "compose",
        "exec",
        "-T",
        "source",
        "psql",
        "-U",
        "source_bootstrap",
        "-d",
        sourceDb,
        "-At",
        "-v",
        "ON_ERROR_STOP=1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let output = "";
    writer.stdout.on("data", (data) => (output += data.toString()));
    try {
      writer.stdin.write(
        "BEGIN; LOCK TABLE large_items IN ACCESS EXCLUSIVE MODE; UPDATE large_items SET amount=amount+1 WHERE id=2; SELECT 'locked';\n",
      );
      await waitFor(
        () => output.includes("locked"),
        "Source writer unavailable",
      );
      if (scheduledStart) run = await scheduledStart();
      else tick();
      await waitFor(
        () =>
          sourceSql(
            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='arcavin-agent' AND wait_event_type='Lock'",
          ) !== "0",
        "Capture never started",
      );
      stopAgent();
      writer.stdin.end("COMMIT;\n");
      await waitFor(
        () => sourceSql("SELECT sum(amount) FROM large_items") === "50025006",
        "Source edit did not commit",
      );
    } finally {
      writer.stdin.end();
      writer.kill("SIGTERM");
    }
  }
  const lost = attempt();
  assert(lost);
  await previous();
  tick();
  assert.equal(attempt(), lost);
  // Advance just the lease clock. The original run deadline stays in effect.
  sql(
    `UPDATE metadata.sync_attempts SET dispatched_at=now()-interval '31 seconds',last_progress_at=last_progress_at-interval '31 seconds' WHERE run_id='${run}'`,
  );
  tick();
  assert.notEqual(attempt(), lost);
  assert.equal(
    sql(`SELECT count(*) FROM metadata.sync_staging WHERE run_id='${run}'`),
    "0",
  );
  runAgent();
  await staged(large, run, 10002);
  assert.equal(
    sql(
      `SELECT attempt_number FROM metadata.sync_attempts WHERE run_id='${run}'`,
    ),
    "2",
  );
  stopAgent();
  await previous();
  const current = (await get(large + "/records")).records.find(
    (r) => r.id === record.id,
  );
  await post(
    large + "/records/" + record.id,
    {
      expected_revision: current.revision,
      values: { [note]: "Edited after capture" },
    },
    200,
    "PATCH",
  );
  const physical = "workspace.t_" + original.id.replaceAll("-", "");
  const local = () =>
    sql(
      `SELECT f_${note.replaceAll("-", "")} FROM ${physical} WHERE id='${record.id}'`,
    );
  const revision = () =>
    Number(sql(`SELECT revision FROM ${physical} WHERE id='${record.id}'`));
  const before = revision();
  const publication = (table) =>
    sql(
      `SELECT count(*) FROM metadata.${table} WHERE event_type='table.sync_published' AND data->>'run_id'='${run}'`,
    );
  const worker = () => promisify(execFile)("docker", workerArgs());
  // Pause after the warehouse changes and audit insert, before committing the outbox.
  sql(`CREATE FUNCTION metadata.pause_publish() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN PERFORM pg_sleep(30); RETURN NEW; END $$;
       CREATE TRIGGER pause_publish BEFORE INSERT ON metadata.outbox FOR EACH ROW
       WHEN (NEW.event_type='table.sync_published' AND NEW.data->>'run_id'='${run}')
       EXECUTE FUNCTION metadata.pause_publish()`);
  const interrupted = worker().then(
    () => false,
    () => true,
  );
  const blocked =
    "FROM pg_stat_activity WHERE datname=current_database() AND usename='arcavin_app' AND wait_event='PgSleep' AND query LIKE 'INSERT INTO metadata.outbox%'";
  try {
    await waitFor(
      () => sql("SELECT count(*) " + blocked) === "1",
      "Publication did not reach outbox",
    );
    assert.equal(
      sql(
        `SELECT sum(f_${field("amount").replaceAll("-", "")}) FROM ${physical}`,
      ),
      "50025003",
    );
    // A second worker must yield while the first still holds the source lock.
    await worker();
    assert.equal(sql("SELECT pg_terminate_backend(pid) " + blocked), "t");
    assert(await interrupted);
  } finally {
    await interrupted;
    sql(
      "DROP TRIGGER pause_publish ON metadata.outbox; DROP FUNCTION metadata.pause_publish()",
    );
  }
  assert.equal((await state(large, run)).state, "staged");
  assert.equal(
    sql(`SELECT count(*) FROM metadata.sync_staging WHERE run_id='${run}'`),
    "10002",
  );
  assert.equal(publication("audit_events"), "0");
  assert.equal(publication("outbox"), "0");
  assert.equal(local(), "Edited after capture");
  assert.equal(revision(), before);
  await previous();
  // No agent is running. Both workers can only recover the verified durable copy.
  await Promise.all([worker(), worker()]);
  tick();
  assert.equal((await state(large, run)).state, "published");
  assert.equal((await get(large)).mirror.published_run_id, run);
  assert.deepEqual(await all(), [10002, 50025006]);
  assert.equal(publication("audit_events"), "1");
  assert.equal(publication("outbox"), "1");
  assert.equal(local(), "Edited after capture");
  const changed = ["1", "2", "10002"].includes(
    String(current.values[field("id")]),
  );
  assert.equal(revision(), before + Number(changed));
  assert.equal(
    sql(`SELECT count(*) FROM metadata.sync_attempts WHERE run_id='${run}'`),
    "0",
  );
  assert.equal(
    sql(`SELECT count(*) FROM metadata.sync_staging WHERE run_id='${run}'`),
    "0",
  );
  console.log(
    "Interrupted capture restarted. Interrupted publication rolled back. Two workers recovered one publication and retained the local edit.",
  );
}
