import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, chmodSync, renameSync } from "node:fs";
import {
  snapshotHarness,
  publishedChecks,
  waitFor,
} from "./snapshot-harness.mjs";
import { recoveryChecks } from "./snapshot-recovery.mjs";

const price = "9007199254740993.123456789012345678";
export function integerEditor({ root, fixtures }, mysql) {
  const file = root + "/agent/sample.sqlite";
  const edit = (statement) => {
    if (mysql) return fixtures.mysql("USE sample;" + statement);
    const next = root + "/agent/next.sqlite";
    copyFileSync(file, next);
    chmodSync(next, 0o600);
    const db = new DatabaseSync(next);
    try {
      db.exec(statement);
    } finally {
      db.close();
    }
    chmodSync(next, 0o400);
    renameSync(next, file);
  };
  const payload = (n) =>
    mysql ? `repeat('x',${n})` : `printf('%.*c',${n},'x')`;
  return { edit, payload };
}

export function prepare(context, mysql) {
  const { edit, payload } = integerEditor(context, mysql);
  const insert = "INSERT INTO large_items ";
  const seq =
    "WITH RECURSIVE seq(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<10002) ";
  edit(`CREATE TABLE large_items(id ${mysql ? "BIGINT" : "INTEGER"} PRIMARY KEY,amount INTEGER NOT NULL,price ${mysql ? "DECIMAL(38,18)" : "TEXT"} NOT NULL,label TEXT,payload TEXT NOT NULL) ${mysql ? "ENGINE=InnoDB" : ""};
 ${mysql ? "SET SESSION cte_max_recursion_depth=11000;" + insert + seq : seq + insert}
 SELECT i,i,'${price}',CASE i WHEN 1 THEN NULL WHEN 2 THEN '' WHEN 3 THEN ' ' ELSE 'ok' END,${payload(100)} FROM seq;
 CREATE TABLE wide_items(id ${mysql ? "BIGINT" : "INTEGER"} PRIMARY KEY,label TEXT,excluded TEXT) ${mysql ? "ENGINE=InnoDB" : ""};
 INSERT INTO wide_items SELECT id,${payload(4000)},'private' FROM large_items WHERE id<=150`);
  return { edit, payload };
}

export async function integerSnapshotChecks(context) {
  const { request, sql, owner, path, transport, agentId, runAgent, stopAgent } =
    context;
  const harness = snapshotHarness(context);
  const { post, get, start, state, tick, staged, publish } = harness;
  for (const connector of ["mysql", "sqlite"]) {
    const mysql = connector === "mysql";
    const { edit, payload } = prepare(context, mysql);
    const source_id = await request(path + "/sources", owner, 200, "POST", {
      connector,
      agent_id: agentId,
      local_name: connector,
      name: "Large " + connector,
    });
    const mirror = await post(path + "/mirrors", {
      name: connector + " items",
      source_id,
      source_table: { schema: mysql ? "sample" : "main", table: "large_items" },
      incremental: false,
    });
    const large = path + "/tables/" + mirror.id;
    await transport("poll", { protocol_version: 2 }, "agent", 200, {
      headers: {
        "content-type": "application/json",
        "arcavin-snapshot-transfer": "1",
        "arcavin-postgres-snapshots": "1",
      },
    });
    assert.match(
      (await post(large + "/sync", { transfer_version: 1 }, 409)).error.message,
      /extraction support/,
    );
    assert.deepEqual(await get(large + "/sync/runs"), []);
    runAgent();
    await waitFor(
      () =>
        sql(
          `SELECT '${connector}'=ANY(snapshot_connectors) FROM metadata.agents WHERE id='${agentId}'`,
        ) === "t",
      "Missing " + connector + " capability",
    );
    const wideMirror = await post(path + "/mirrors", {
      name: connector + " wide items",
      source_id,
      source_table: { schema: mysql ? "sample" : "main", table: "wide_items" },
      columns: ["id", "label"].map((name, i) => ({
        name,
        source: {
          name,
          data_type: i ? "text" : "int8",
          primary_key: i === 0,
          nullable: i === 1,
        },
      })),
      incremental: false,
    });
    const wide = path + "/tables/" + wideMirror.id;
    const wideRun = await start(wide);
    tick();
    await staged(wide, wideRun, 150);
    await publish(wide, wideRun);
    assert.deepEqual(
      (await get(wide)).fields.map((f) => f.source_column).sort(),
      ["id", "label"],
    );
    const ordinary = await post(large + "/sync", {});
    await waitFor(async () => {
      tick();
      return (await state(large, ordinary.id)).state === "failed";
    }, "Ordinary job exceeded its limit");
    assert.equal((await state(large, ordinary.id)).error, "result_too_large");
    const first = await start(large);
    tick();
    const bytes = await staged(large, first, 10002);
    assert.equal((await get(large)).fields.length, 0);
    assert.equal((await publish(large, first)).inserted_count, 10002);
    const checks = await publishedChecks({ ...context, post, get, large });
    const col = (name) => "f_" + checks.field(name).replaceAll("-", "");
    const label = col("label");
    const physical = "workspace.t_" + mirror.id.replaceAll("-", "");
    const exact = () =>
      assert.equal(
        sql(
          `SELECT count(*) FILTER(WHERE ${col("price")}::text='${price}'),count(*) FILTER(WHERE ${col("id")}=1 AND ${label} IS NULL),count(*) FILTER(WHERE ${col("id")}=2 AND ${label}=''),count(*) FILTER(WHERE ${col("id")}=3 AND ${label}=' ') FROM ${physical}`,
        ),
        "10002|1|1|1",
      );
    exact();
    async function interrupt(run) {
      // Leave the first batch durable while the next acknowledgement is pending.
      sql(`CREATE FUNCTION metadata.pause_batch() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN PERFORM pg_sleep(3); RETURN NEW; END $$;
 CREATE TRIGGER pause_batch BEFORE INSERT ON metadata.sync_batches FOR EACH ROW WHEN (NEW.sequence=1) EXECUTE FUNCTION metadata.pause_batch()`);
      try {
        tick();
        await waitFor(
          () =>
            sql(
              "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND usename='arcavin_app' AND wait_event='PgSleep' AND query LIKE 'INSERT INTO metadata.sync_batches%'",
            ) === "1",
          "Second batch never arrived",
        );
        stopAgent();
      } finally {
        sql(
          "DROP TRIGGER pause_batch ON metadata.sync_batches; DROP FUNCTION metadata.pause_batch()",
        );
      }
      const rows = Number(
        sql(`SELECT count(*) FROM metadata.sync_staging WHERE run_id='${run}'`),
      );
      assert(rows > 0 && rows < 10002);
      edit("UPDATE large_items SET amount=amount+1 WHERE id IN(1,2,10002)");
    }
    await recoveryChecks({
      ...context,
      ...harness,
      ...checks,
      large,
      first,
      waitFor,
      interrupt,
    });
    exact();
    runAgent();
    async function reject(statement, error = "result_too_large") {
      const previous = (await get(large)).mirror.published_run_id;
      edit(statement);
      const id = await start(large);
      tick();
      await waitFor(
        async () => (await state(large, id)).state === "failed",
        "Failed capture was not reported",
      );
      assert.equal((await state(large, id)).error, error);
      assert.equal((await get(large)).mirror.published_run_id, previous);
      assert.deepEqual(await checks.all(), [10002, 50025006]);
    }
    await reject(
      `INSERT INTO large_items VALUES(10003,10003,'${price}',NULL,'x')`,
    );
    const spare = 10000000 - bytes;
    const width = `100+${Math.floor(spare / 10002)}+CASE WHEN id<=${spare % 10002} THEN 1 ELSE 0 END`;
    edit(
      `DELETE FROM large_items WHERE id=10003; UPDATE large_items SET payload=${payload(width)}`,
    );
    const limit = await start(large);
    tick();
    assert.equal(await staged(large, limit, 10002), 10000000);
    await publish(large, limit);
    exact();
    await reject(
      `UPDATE large_items SET payload=${payload("length(payload)+1")} WHERE id=1`,
    );
    await reject(
      "ALTER TABLE large_items ADD COLUMN additional TEXT",
      "unsupported_schema",
    );
    stopAgent();
    console.log(connector, "snapshot limits, exact values and recovery passed");
  }
}
