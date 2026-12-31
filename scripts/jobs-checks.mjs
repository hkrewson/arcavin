import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
export async function jobsChecks({
  request,
  sql,
  docker,
  db,
  owner,
  ws,
  view,
  viewer,
  grant,
  base,
  browser = false,
}) {
  const root = `/workspaces/${ws}/tables`,
    command = (b) => ({ request_id: randomUUID(), ...b });
  let t = await request(
    root,
    owner,
    201,
    "POST",
    command({ name: "A live calculation table" }),
  );
  const path = `${root}/${t.id}`,
    physical = `workspace.t_${t.id.replaceAll("-", "")}`;
  t = await request(
    path + "/fields",
    owner,
    201,
    "POST",
    command({ name: "Cost", kind: "decimal", expected_version: t.version }),
  );
  const cost = t.fields[0].id;
  let variable = await request(
    path + "/variables",
    owner,
    201,
    "POST",
    command({ name: "Rate", scope: "table", kind: "decimal", value: "2" }),
  );
  t = await request(
    path + "/formulas",
    owner,
    200,
    "PUT",
    command({
      name: "Total",
      expression: "{Cost} * $table.{Rate}",
      expected_version: t.version,
    }),
  );
  const total = t.fields.find((f) => f.kind === "formula").id;
  let record;
  for (let i = 0; i < 205; i++) {
    const r = await request(
      path + "/records",
      owner,
      201,
      "POST",
      command({ values: { [cost]: String(i + 1) } }),
    );
    if (i === 0) record = r;
  }
  const status = () => request(path + "/calculation", owner);
  // Scheduling failure must roll back the source edit, audit/outbox and receipt.
  const beforeJob = sql(
    `SELECT generation FROM metadata.calculation_jobs WHERE table_id='${t.id}'`,
  );
  const beforeAudit = sql("SELECT count(*) FROM metadata.audit_events");
  sql(
    `ALTER TABLE metadata.calculation_jobs ADD CONSTRAINT injected_queue_failure CHECK(table_id<>'${t.id}'::uuid) NOT VALID`,
  );
  await request(
    path + `/records/${record.id}`,
    owner,
    503,
    "PATCH",
    command({ expected_revision: record.revision, values: { [cost]: "99" } }),
  );
  sql(
    "ALTER TABLE metadata.calculation_jobs DROP CONSTRAINT injected_queue_failure",
  );
  assert.equal(
    sql(
      `SELECT generation FROM metadata.calculation_jobs WHERE table_id='${t.id}'`,
    ),
    beforeJob,
  );
  assert.equal(sql("SELECT count(*) FROM metadata.audit_events"), beforeAudit);
  assert.equal(
    (await request(path + `/records/${record.id}`, owner)).values[cost],
    "1",
  );

  assert.equal((await status()).state, "pending");
  assert.equal(
    (await request(path + `/records/${record.id}`, owner)).values[total],
    "2",
  );
  await request(path + "/calculation", null, 401);
  await request(path + "/calculation", view.token, 404);
  await grant(t.id, viewer.id, ["table_read"]);
  await request(path + "/calculation", view.token);
  const names = [`arcavin-job-a-${t.id}`, `arcavin-job-b-${t.id}`];
  const start = (name) =>
    docker(
      "compose",
      "run",
      "--rm",
      "--no-deps",
      "-d",
      "--name",
      name,
      "-e",
      `DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/${db}`,
      "worker",
    );
  const stop = (name) => {
    try {
      docker("rm", "-f", name);
    } catch {}
  };
  const wait = async (fn) => {
    for (let i = 0; i < 100; i++) {
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw Error("Worker condition timed out");
  };
  const current = () =>
    wait(async () => {
      const s = await status();
      return s.generation === s.completed_generation;
    });
  let locker;
  async function lock() {
    locker = spawn(
      "docker",
      [
        "compose",
        "exec",
        "-T",
        "database",
        "psql",
        "-U",
        "arcavin_bootstrap",
        "-d",
        db,
        "-At",
        "-v",
        "ON_ERROR_STOP=1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    const ready = new Promise((resolve, reject) => {
      locker.stdout.on("data", (d) => {
        if (String(d).includes("LOCK_READY")) resolve();
      });
      locker.on("exit", () => reject(Error("Lock session exited")));
    });
    locker.stdin.write(
      `BEGIN; LOCK TABLE ${physical} IN ACCESS EXCLUSIVE MODE; SELECT 'LOCK_READY';\n`,
    );
    await ready;
  }
  async function unlock() {
    if (!locker) return;
    const p = locker;
    locker = null;
    await new Promise((resolve) => {
      p.on("exit", resolve);
      p.stdin.end("COMMIT;\n\\q\n");
    });
  }
  const change = async (value) => {
    variable = await request(
      path + `/variables/${variable.id}`,
      owner,
      200,
      "PATCH",
      command({ name: "Rate", value, expected_version: variable.version }),
    );
  };
  try {
    start(names[0]);
    start(names[1]);
    await current();
    assert.equal(
      Number(
        sql(
          `SELECT count(*) FROM metadata.calculated_records WHERE table_id='${t.id}'`,
        ),
      ),
      205,
    );
    assert.equal(
      sql(
        `SELECT result->'values'->>'${total}' FROM metadata.calculated_records WHERE table_id='${t.id}' AND record_id='${record.id}'`,
      ),
      "2",
    );
    stop(names[0]);
    stop(names[1]);
    // A worker snapshots the old generation then blocks on the source table.
    await change("3");
    await lock();
    start(names[0]);
    await wait(
      () =>
        sql(
          `SELECT count(*) FROM pg_stat_activity WHERE datname='${db}' AND wait_event_type='Lock' AND query LIKE 'SELECT jsonb_build_object%'`,
        ) === "1",
    );
    const before = await status();
    await change("4");
    await unlock();
    await current();
    assert((await status()).generation > before.generation);
    assert.equal(
      sql(
        `SELECT result->'values'->>'${total}' FROM metadata.calculated_records WHERE table_id='${t.id}' AND record_id='${record.id}'`,
      ),
      "4",
    );
    stop(names[0]);
    // A killed worker leaves a lease. A second worker resumes after expiry.
    await change("5");
    await lock();
    start(names[0]);
    await wait(
      () =>
        sql(
          `SELECT (lease_token IS NOT NULL)::text FROM metadata.calculation_jobs WHERE table_id='${t.id}'`,
        ) === "true",
    );
    stop(names[0]);
    const oldToken = sql(
      `SELECT lease_token FROM metadata.calculation_jobs WHERE table_id='${t.id}'`,
    );
    assert(oldToken);
    await unlock();
    sql(
      `UPDATE metadata.calculation_jobs SET lease_until=now()-interval '1 second' WHERE table_id='${t.id}'`,
    );
    start(names[1]);
    await current();
    assert.equal(
      (await request(path + `/records/${record.id}`, owner)).values[total],
      "5",
    );
    // Expired but still running owners cannot publish under a replacement lease.
    stop(names[1]);
    await change("5.5");
    await lock();
    start(names[0]);
    await wait(
      () =>
        sql(
          `SELECT count(*) FROM pg_stat_activity WHERE datname='${db}' AND wait_event_type='Lock' AND query LIKE 'SELECT jsonb_build_object%'`,
        ) === "1",
    );
    const expiredToken = sql(
      `SELECT lease_token FROM metadata.calculation_jobs WHERE table_id='${t.id}'`,
    );
    sql(
      `UPDATE metadata.calculation_jobs SET lease_until=now()-interval '1 second' WHERE table_id='${t.id}'`,
    );
    start(names[1]);
    await wait(() => {
      const token = sql(
        `SELECT lease_token FROM metadata.calculation_jobs WHERE table_id='${t.id}'`,
      );
      return token && token !== expiredToken;
    });
    await unlock();
    await current();
    stop(names[0]);
    stop(names[1]);
    assert.equal(
      (await request(path + `/records/${record.id}`, owner)).values[total],
      "5.5",
    );
    // Pause after a committed first page, kill the process, then resume the cursor.
    await change("5.75");
    sql(
      `CREATE FUNCTION metadata.test_pause_page() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.table_id='${t.id}'::uuid AND NEW.cursor_id IS NOT NULL AND OLD.cursor_id IS NULL AND NEW.completed_generation<NEW.generation THEN NEW.available_at=now()+interval '1 hour'; END IF; RETURN NEW; END $$; CREATE TRIGGER test_pause_page BEFORE UPDATE ON metadata.calculation_jobs FOR EACH ROW EXECUTE FUNCTION metadata.test_pause_page()`,
    );
    start(names[0]);
    await wait(
      () =>
        sql(
          `SELECT (cursor_id IS NOT NULL)::text FROM metadata.calculation_jobs WHERE table_id='${t.id}'`,
        ) === "true",
    );
    stop(names[0]);
    assert.equal(
      Number(
        sql(
          `SELECT count(*) FROM metadata.calculated_records WHERE table_id='${t.id}'`,
        ),
      ),
      100,
    );
    sql(
      `DROP TRIGGER test_pause_page ON metadata.calculation_jobs; DROP FUNCTION metadata.test_pause_page(); UPDATE metadata.calculation_jobs SET available_at=now() WHERE table_id='${t.id}'`,
    );
    start(names[1]);
    await current();
    assert.equal(
      Number(
        sql(
          `SELECT count(*) FROM metadata.calculated_records WHERE table_id='${t.id}'`,
        ),
      ),
      205,
    );
    // Force publication failure; retry is durable and no partial cache is current.
    stop(names[1]);
    await change("6");
    sql(
      "ALTER TABLE metadata.calculated_records ADD CONSTRAINT injected_job_failure CHECK(false) NOT VALID",
    );
    start(names[0]);
    await wait(
      () =>
        sql(
          `SELECT (attempts>0)::text FROM metadata.calculation_jobs WHERE table_id='${t.id}'`,
        ) === "true",
    );
    assert.equal((await status()).state, "retrying");
    assert.equal(
      (await request(path + `/records/${record.id}`, owner)).values[total],
      "6",
    );
    sql(
      "ALTER TABLE metadata.calculated_records DROP CONSTRAINT injected_job_failure",
    );
    await current();
    // A runtime formula error remains an explicit error in durable results.
    t = await request(path, owner);
    t = await request(
      path + "/formulas",
      owner,
      200,
      "PUT",
      command({
        field_id: total,
        name: "Total",
        expression: "{Cost} / 0",
        expected_version: t.version,
      }),
    );
    await current();
    const failed = await request(path + `/records/${record.id}`, owner);
    assert.equal(failed.values[total], null);
    assert.equal(failed.formula_errors[total], "division_by_zero");
    t = await request(
      path + "/formulas",
      owner,
      200,
      "PUT",
      command({
        field_id: total,
        name: "Total",
        expression: "{Cost} * $table.{Rate}",
        expected_version: t.version,
      }),
    );
    await current();
    if (browser) {
      const { liveBrowser } = await import("./live-browser.mjs");
      await liveBrowser({
        base,
        owner,
        table: t,
        record,
        cost,
        total,
        change,
        current,
        stopWorker: () => stop(names[0]),
        startWorker: () => start(names[0]),
      });
    }
    // Deletion invalidates the generation and removes the old cached row.
    await request(
      path + `/records/${record.id}`,
      owner,
      200,
      "DELETE",
      command({ expected_revision: record.revision }),
    );
    await current();
    assert.equal(
      Number(
        sql(
          `SELECT count(*) FROM metadata.calculated_records WHERE table_id='${t.id}'`,
        ),
      ),
      204,
    );
    console.log(
      "Durable calculation checks passed: paging, two workers, superseded generation, killed-worker lease recovery, retry/rollback, error values, and cache cleanup.",
    );
  } finally {
    await unlock();
    for (const name of names) stop(name);
  }
}
