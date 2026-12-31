import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import {
  publishedChecks,
  snapshotHarness,
  waitFor,
} from "./snapshot-harness.mjs";

export async function scheduleAcceptance(context) {
  const { agentId, db, launch, stopAgent, path, sourceId, sourceSql, sql } =
    context;
  const {
    ARCAVIN_PREVIOUS_AGENT_IMAGE: previous,
    ARCAVIN_LEGACY_AGENT_IMAGE: legacy,
    ARCAVIN_ACCEPTANCE_ARCHIVE: archive,
    ARCAVIN_BACKUP_KEY: key,
  } = process.env;
  assert(
    previous &&
      legacy &&
      new Set([previous, legacy, "arcavin-dev-api"]).size === 3,
    "Supply distinct previous and pre-transfer agent images",
  );
  const harness = snapshotHarness({
    ...context,
    workerSettings: [
      "ARCAVIN_LARGE_SCHEDULES=true",
      "ARCAVIN_POSTGRES_SNAPSHOTS=true",
    ],
  });
  const { post, get, start, staged, tick, publish } = harness;
  sourceSql(`CREATE TABLE large_items(id bigint PRIMARY KEY, amount integer NOT NULL,label text);
 INSERT INTO large_items SELECT i,i,repeat('x',100) FROM generate_series(1,10002) i;
 GRANT SELECT ON large_items TO arcavin_source_reader`);
  const table = await post(path + "/mirrors", {
    name: "Scheduled stock",
    source_id: sourceId,
    source_table: { schema: "public", table: "large_items" },
    incremental: false,
  });
  const url = path + "/tables/" + table.id;
  const mirror = async () => (await get(url)).mirror;
  const runs = () => get(url + "/sync/runs");
  async function connect(image, compatible) {
    sql(`UPDATE metadata.agents SET last_seen_at=NULL WHERE id='${agentId}'`);
    launch(image);
    await waitFor(
      () =>
        sql(
          `SELECT last_seen_at IS NOT NULL AND ${compatible ? "incremental_transfer AND transfer_version=1" : "transfer_version IS NULL"} FROM metadata.agents WHERE id='${agentId}'`,
        ) === "t",
      "Missing agent poll",
    );
  }
  await connect(previous, true);
  const baseline = await start(url);
  tick();
  await staged(url, baseline, 10002);
  await publish(url, baseline);
  const { all, filtered, checkNote } = await publishedChecks({
    ...context,
    ...harness,
    large: url,
  });
  const save = async () =>
    post(
      url + "/sync",
      {
        expected_version: (await mirror()).version,
        enabled: true,
        interval_minutes: 1,
        schedule_transfer: "large",
        incremental: true,
      },
      200,
      "PATCH",
    );
  await save();
  stopAgent();
  await connect(legacy, false);
  sql(
    `UPDATE metadata.mirrors SET next_run_at=now()-interval '1 second' WHERE table_id='${table.id}'`,
  );
  tick();
  const blocked = await mirror();
  assert.equal(
    blocked.schedule_check.blocked_reason,
    "schedule_agent_unavailable",
  );
  assert.equal(blocked.published_run_id, baseline);
  assert.equal((await runs()).length, 1);
  console.log(
    "Pre-transfer agent blocked without fallback. Prior publication retained.",
  );
  stopAgent();
  await connect(previous, true);
  const scheduled = await save();
  const firstDue = Date.parse(scheduled.next_run_at);
  for (let i = 0; i < 3; i++) {
    if (i === 1) {
      stopAgent();
      await connect(undefined, true);
      sourceSql("UPDATE large_items SET amount=amount+1 WHERE id=1");
    }
    const due = firstDue + 60000 * i;
    assert.equal(Date.parse((await mirror()).next_run_at), due);
    await delay(Math.max(0, due - Date.now() - 1200));
    tick();
    if (Date.now() < due) assert.equal((await runs()).length, i + 1);
    await delay(Math.max(0, due - Date.now() + 100));
    if ((await runs()).length === i + 1) tick();
    const [job] = await runs();
    assert(job.scheduled && job.incremental && job.progress.large_transfer);
    await staged(url, job.id, 10002);
    const run = await publish(url, job.id);
    const m = await mirror();
    assert.equal((await runs()).length, i + 2);
    assert.equal(m.schedule_check.missed_intervals, 0);
    assert.equal(Date.parse(m.schedule_check.due_at), due);
    assert.equal(Date.parse(m.next_run_at), due + 60000);
    assert.equal(run.updated_count, i === 1 ? 1 : 0);
    assert.equal(run.unchanged_count, 10002 - run.updated_count);
    assert.deepEqual(await all(), [10002, i ? 50025004 : 50025003]);
    assert.deepEqual(await filtered(), [10001, i ? 50015002 : 50015001]);
    checkNote();
    assert.equal(
      sql(
        "SELECT (SELECT count(*) FROM metadata.sync_staging)+(SELECT count(*) FROM metadata.sync_attempts)+(SELECT count(*) FROM metadata.sync_batches)",
      ),
      "0",
    );
    console.log(
      JSON.stringify({
        agent: i ? "candidate" : "previous",
        due: m.schedule_check.due_at,
        start: run.created_at,
        finish: run.finished_at,
        updated: run.updated_count,
        unchanged: run.unchanged_count,
        all: await all(),
        filtered: await filtered(),
      }),
    );
  }
  if (archive) {
    assert(key && /^arcavin_identity_test_[0-9a-f]+$/.test(db));
    execFileSync("bash", [
      "-eo",
      "pipefail",
      "-c",
      'docker compose exec -T database pg_dump -U arcavin_bootstrap -d "$1" -Fc | node ops/homelab/archive.mjs encrypt "$2" "$3"',
      "archive",
      db,
      key,
      archive,
    ]);
    console.log("Encrypted disposable scheduled mirror archived.");
  }
}
