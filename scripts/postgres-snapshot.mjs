import {
  snapshotHarness,
  publishedChecks,
  waitFor,
} from "./snapshot-harness.mjs";
// Real read-only PostgreSQL agent, isolated API and one worker process per transition.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
export async function postgresSnapshotChecks({
  request,
  sql,
  docker,
  db,
  owner,
  path,
  sourceId,
  sourceSql,
  sourceDb,
  runAgent,
  stopAgent,
  transport,
  agentId,
}) {
  const { post, get, tick, start, state, staged, publish, workerArgs } = snapshotHarness({
    request,
    sql,
    docker,
    db,
    owner,
    path,
  });
  sourceSql(`CREATE TABLE large_items(id bigint PRIMARY KEY,amount integer NOT NULL,label text);
    INSERT INTO large_items SELECT i,i,repeat('x',100) FROM generate_series(1,10002) i;
    CREATE TABLE wide_items(id uuid PRIMARY KEY,amount integer NOT NULL,label text,private_note text);
    INSERT INTO wide_items SELECT md5(i::text)::uuid,i,repeat('w',4000),'excluded' FROM generate_series(1,150) i;
    GRANT SELECT ON large_items,wide_items TO arcavin_source_reader`);
  const create = async (table, columns) => {
    const mirror = await post(path + "/mirrors", {
      name: table,
      source_id: sourceId,
      source_table: { schema: "public", table },
      columns,
      incremental: true,
    });
    return path + "/tables/" + mirror.id;
  };
  const large = await create("large_items");
  await transport("poll", { protocol_version: 2 }, "agent", 200, {
    headers: {
      "content-type": "application/json",
      "arcavin-snapshot-transfer": "1",
    },
  });
  const old = await post(large + "/sync", { transfer_version: 1 }, 409);
  assert.match(old.error.message, /extraction support/);
  assert.deepEqual(await get(large + "/sync/runs"), []);
  runAgent();
  await waitFor(
    () =>
      sql(
        `SELECT 'postgresql'=ANY(snapshot_connectors) FROM metadata.agents WHERE id='${agentId}'`,
      ) === "t",
    "Agent capability missing",
  );
  const blocked = await post(path + "/mirrors", {
    name: "Disabled large schedule",
    source_id: sourceId,
    source_table: { schema: "public", table: "large_items" },
    interval_minutes: 15,
    schedule_transfer: "large",
  }, 409);
  assert.match(blocked.error.message, /scheduled transfers are disabled/);
  assert.equal((await get(large + "/sync/schedule")).large_full, "schedules_disabled");
  const first = await start(large);
  // Wait for the agent's SELECT after it has acquired its repeatable-read snapshot.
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
  writer.stdout.on("data", (d) => (output += d.toString()));
  try {
    writer.stdin.write(
      "BEGIN; LOCK TABLE large_items IN ACCESS EXCLUSIVE MODE; UPDATE large_items SET amount=amount+1 WHERE id IN(1,10002); SELECT 'locked';\n",
    );
    await waitFor(
      () => output.includes("locked"),
      "Writer did not acquire lock",
    );
    tick();
    await waitFor(
      () =>
        sourceSql(
          "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='arcavin-agent' AND wait_event_type='Lock'",
        ) !== "0",
      "Agent did not wait for source writer",
    );
    writer.stdin.end("COMMIT;\n");
    await staged(large, first, 10002);
  } finally {
    writer.stdin.end();
    writer.kill("SIGTERM");
  }
  assert.equal(sourceSql("SELECT sum(amount) FROM large_items"), "50025005");
  assert.equal((await get(large)).fields.length, 0);
  assert.equal((await publish(large, first)).inserted_count, 10002);
  const { original, record, note, field, all, filtered, checkNote } =
    await publishedChecks({ post, get, request, sql, owner, path, large });
  if (process.argv.includes("--recovery")) {
    const { recoveryChecks } = await import("./snapshot-recovery.mjs");
    return recoveryChecks({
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
      workerArgs,
      tick,
      runAgent,
      stopAgent,
    });
  }
  const second = await start(large);
  tick();
  const initialBytes = await staged(large, second, 10002);
  assert.deepEqual(await all(), [10002, 50025003]);
  const refresh = await publish(large, second);
  assert.equal(refresh.updated_count, 2);
  assert.equal(refresh.unchanged_count, 10000);
  assert.deepEqual(await all(), [10002, 50025005]);
  assert.deepEqual(await filtered(), [10001, 50015002]);

  checkNote();
  const wide = await create(
    "wide_items",
    ["id", "amount", "label"].map((name, i) => ({
      name,
      source: {
        name,
        data_type: ["uuid", "int4", "text"][i],
        primary_key: i === 0,
        nullable: i === 2,
      },
    })),
  );
  const wideRun = await start(wide);
  tick();
  await staged(wide, wideRun, 150);
  await publish(wide, wideRun);
  assert.deepEqual(
    (await get(wide)).fields.map((f) => f.source_column).sort(),
    ["amount", "id", "label"],
  );
  assert.equal(
    sql(
      `SELECT count(*) FROM metadata.mirror_records WHERE table_id='${wide.split("/").at(-1)}' AND present`,
    ),
    "150",
  );

  const wideFields = (await get(wide)).fields;
  const wideId = wideFields
    .find((f) => f.source_column === "id")
    .id.replaceAll("-", "");
  const wideAmount = wideFields
    .find((f) => f.source_column === "amount")
    .id.replaceAll("-", "");
  assert.equal(
    sql(
      `SELECT count(*) FROM workspace.t_${wide.split("/").at(-1).replaceAll("-", "")} WHERE id=f_${wideId} AND id=md5(f_${wideAmount}::integer::text)::uuid`,
    ),
    "150",
  );
  const ordinary = await post(wide + "/sync", {});
  assert(ordinary.incremental);
  await waitFor(async () => {
    tick();
    return (await state(wide, ordinary.id)).state === "failed";
  }, "Ordinary job did not enforce its size limit");
  assert.equal((await state(wide, ordinary.id)).error, "result_too_large");
  assert.equal((await get(wide)).mirror.published_run_id, wideRun);

  sourceSql("INSERT INTO large_items VALUES(10003,10003,'extra')");
  const over = await start(large);
  tick();
  await waitFor(
    async () => (await state(large, over)).state === "failed",
    "Oversized source did not fail",
  );
  assert.equal((await state(large, over)).error, "result_too_large");
  assert.deepEqual(await all(), [10002, 50025005]);
  assert.equal((await get(large)).mirror.published_run_id, second);
  checkNote();
  // All label bytes are ASCII. Add exactly the remaining budget, then one more byte.
  const spare = 10000000 - initialBytes;
  sourceSql(
    `DELETE FROM large_items WHERE id=10003; UPDATE large_items SET label=repeat('x',100+${Math.floor(spare / 10002)}+CASE WHEN id<=${spare % 10002} THEN 1 ELSE 0 END)`,
  );
  const atLimit = await start(large);
  tick();
  assert.equal(await staged(large, atLimit, 10002), 10000000);
  await publish(large, atLimit);
  checkNote();
  for (const [statement, error] of [
    ["UPDATE large_items SET label=label||'x' WHERE id=1", "result_too_large"],
    [
      "ALTER TABLE large_items ADD COLUMN additional text",
      "unsupported_schema",
    ],
  ]) {
    sourceSql(statement);
    const bad = await start(large);
    tick();
    await waitFor(
      async () => (await state(large, bad)).state === "failed",
      "Failed capture was not reported",
    );
    assert.equal((await state(large, bad)).error, error);
    assert.equal((await get(large)).mirror.published_run_id, atLimit);
    assert.deepEqual(await all(), [10002, 50025005]);
    checkNote();
  }
  console.log(
    "PostgreSQL full snapshots, concurrent source edits, dashboard reconciliation, projection and rejection passed.",
  );
}
