import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { incrementalSchedule } from "./schedule-incremental.mjs";
import { prepare } from "./integer-snapshots.mjs";
import {
  snapshotHarness,
  waitFor,
  publishedChecks,
} from "./snapshot-harness.mjs";

const delta = { transfer_version: 1, transfer_incremental: true };
export async function incrementalChecks(context) {
  const { request, owner, path, sourceSql, agentId, sql, runAgent, stopAgent } =
    context;
  const scheduled = process.argv.includes("--schedule-incremental");
  const harness = snapshotHarness({
    ...context,
    workerSettings: scheduled
      ? [
          "ARCAVIN_LARGE_SCHEDULES=true",
          "ARCAVIN_POSTGRES_SNAPSHOTS=true",
          "ARCAVIN_MYSQL_SNAPSHOTS=true",
          "ARCAVIN_SQLITE_SNAPSHOTS=true",
        ]
      : [],
  });
  const { post, get, tick, start, staged, publish } = harness;
  sourceSql(`CREATE TABLE large_items(id bigint PRIMARY KEY,amount integer NOT NULL,label text);
 INSERT INTO large_items SELECT i,i,repeat('x',100) FROM generate_series(1,10002) i;
 GRANT SELECT ON large_items TO arcavin_source_reader`);
  const drivers = [
    ["postgresql", "public", sourceSql],
    ["mysql", "sample", prepare(context, true).edit],
    ["sqlite", "main", prepare(context, false).edit],
  ];
  const launch = async () => {
    runAgent();
    await waitFor(
      () =>
        sql(
          `SELECT incremental_transfer FROM metadata.agents WHERE id='${agentId}'`,
        ) === "t",
      "Missing incremental capability",
    );
  };
  await launch();
  for (const [connector, schema, edit] of drivers) {
    const source_id =
      connector === "postgresql"
        ? context.sourceId
        : await request(path + "/sources", owner, 200, "POST", {
            connector,
            agent_id: agentId,
            local_name: connector,
            name: connector,
          });
    const create = async (name) =>
      (
        await post(path + "/mirrors", {
          name: connector + " " + name,
          source_id,
          source_table: { schema, table: "large_items" },
          incremental: false,
        })
      ).id;
    const id = await create("incremental"),
      ref = await create("full");
    const large = path + "/tables/" + id,
      full = path + "/tables/" + ref;
    await post(large + "/sync", { transfer_incremental: true }, 400);
    await post(large + "/sync", delta, 409);
    const first = await start(large);
    tick();
    const initial = await staged(large, first, 10002);
    await publish(large, first);
    const checks = await publishedChecks({ ...context, post, get, large });
    if (!scheduled && connector === "postgresql") {
      stopAgent();
      await replayChecks(context, harness, large, first);
      await launch();
    }
    // Field UUIDs differ across mirrors. Compare columns in source-name order.
    const select = async (table) => {
      const { fields } = await get(path + "/tables/" + table);
      const columns = fields
        .filter((f) => f.source_column)
        .sort((a, b) => a.source_column.localeCompare(b.source_column))
        .map((f) => "w.f_" + f.id.replaceAll("-", ""));
      return `SELECT m.record_id,m.present,m.source_hash,m.source_bytes,${columns.join(",")}
        FROM metadata.mirror_records m JOIN workspace.t_${table.replaceAll("-", "")} w ON w.id=m.record_id
        WHERE m.table_id='${table}'`;
    };
    const schedule = scheduled
      ? await incrementalSchedule(
          context,
          harness,
          checks,
          connector,
          source_id,
          large,
        )
      : null;
    let previous = 10002;
    async function compare(label, n, inserted, updated, absent, total) {
      const body = { ...delta, request_id: randomUUID() };
      const job = schedule
        ? await schedule.due()
        : await post(large + "/sync", body);
      assert.equal(job.incremental, true);
      if (!schedule) {
        assert.equal((await post(large + "/sync", body)).id, job.id);
        tick();
      }
      const bytes = await staged(large, job.id, n);
      if (label === "unchanged") assert.equal(bytes, initial);
      const same = n - inserted - updated;
      assert.equal(
        sql(
          `SELECT checkpoint_page,checkpoint_done,(SELECT count(*) FROM metadata.sync_staging WHERE run_id='${job.id}' AND unchanged AND values='{}') FROM metadata.sync_attempts WHERE run_id='${job.id}'`,
        ),
        `${Math.ceil(previous / 1000) - 1}|t|${same}`,
      );
      const verifyRevisions = schedule?.keepRevisions(job.id, same);
      const result = await publish(large, job.id);
      verifyRevisions?.();
      await schedule?.verifyLink(!["disappearance", "insert"].includes(label));
      assert.deepEqual(
        [
          result.inserted_count,
          result.updated_count,
          result.absent_count,
          result.unchanged_count,
        ],
        [inserted, updated, absent, same],
      );
      const control = await start(full);
      tick();
      assert.equal(await staged(full, control, n), bytes);
      await publish(full, control);
      const actual = await select(id),
        expected = await select(ref);
      assert.equal(
        sql(
          `SELECT count(*) FROM ((${actual} EXCEPT ${expected}) UNION ALL (${expected} EXCEPT ${actual})) difference`,
        ),
        "0",
      );
      checks.checkNote();
      // Absent rows remain visible in an unfiltered dashboard.
      const amount = "f_" + checks.field("amount").replaceAll("-", "");
      assert.equal(
        sql(`SELECT count(*),sum(w.${amount}) FROM workspace.t_${id.replaceAll("-", "")} w
        JOIN metadata.mirror_records m ON m.record_id=w.id WHERE m.table_id='${id}' AND m.present`),
        `${n}|${total}`,
      );
      const retained =
        {
          disappearance: 10002,
          insert: 10002,
          return: 10003,
          recovered: 10003,
        }[label] ?? 0;
      assert.deepEqual(await checks.all(), [
        n + Number(retained > 0),
        total + retained,
      ]);
      previous = n;
      console.log(connector, label, "matched independent full publication");
    }
    if (!scheduled && connector === "postgresql") {
      // Simulate pre-migration fingerprints with no stored byte counts.
      sql(
        `UPDATE metadata.mirror_records SET source_bytes=NULL WHERE table_id='${id}'`,
      );
      const bootstrap = await post(large + "/sync", delta);
      tick();
      assert.equal(await staged(large, bootstrap.id, 10002), initial);
      assert.equal(
        sql(
          `SELECT checkpoint_page,checkpoint_done,(SELECT count(*) FROM metadata.sync_staging WHERE run_id='${bootstrap.id}' AND unchanged) FROM metadata.sync_attempts WHERE run_id='${bootstrap.id}'`,
        ),
        "0|t|0",
      );
      assert.equal((await publish(large, bootstrap.id)).unchanged_count, 10002);
    }
    await compare("unchanged", 10002, 0, 0, 0, 50025003);
    edit("UPDATE large_items SET amount=amount+1 WHERE id IN(2,9999)");
    await compare("update", 10002, 0, 2, 0, 50025005);
    edit("DELETE FROM large_items WHERE id=10002");
    await compare("disappearance", 10001, 0, 0, 1, 50015003);
    edit(
      "INSERT INTO large_items SELECT 10003,10003," +
        (connector === "postgresql" ? "label" : "price,label,payload") +
        " FROM large_items WHERE id=4",
    );
    await compare("insert", 10002, 1, 0, 0, 50025006);
    edit(
      "DELETE FROM large_items WHERE id=10003; INSERT INTO large_items SELECT 10002,10002," +
        (connector === "postgresql" ? "label" : "price,label,payload") +
        " FROM large_items WHERE id=4",
    );
    await compare("return", 10002, 0, 1, 1, 50025005);
    if (schedule) {
      await schedule.invalidate();
      await compare("recovered", 10002, 0, 0, 0, 50025005);
    }
    if (!scheduled && connector === "postgresql") {
      const previousRun = (await get(large)).mirror.published_run_id;
      edit("INSERT INTO large_items VALUES(10004,10004,'extra')");
      const over = await post(large + "/sync", delta);
      tick();
      await waitFor(
        async () => (await harness.state(large, over.id)).state === "failed",
        "Row budget was not enforced",
      );
      assert.equal(
        (await harness.state(large, over.id)).error,
        "result_too_large",
      );
      assert.equal((await get(large)).mirror.published_run_id, previousRun);
    }
  }
}

async function replayChecks(
  { transport, sql },
  { post, get, tick, state },
  large,
  first,
) {
  const poll = (incremental) =>
    transport("poll", { protocol_version: 2 }, "agent", 200, {
      headers: {
        "content-type": "application/json",
        "arcavin-snapshot-transfer": "1",
        "arcavin-postgres-snapshots": "1",
        ...(incremental ? { "arcavin-incremental-transfer": "1" } : {}),
      },
    });
  await poll(false);
  await post(large + "/sync", delta, 409);
  await poll(true);
  const job = await post(large + "/sync", delta);
  tick();
  const { open } = (await poll(true)).snapshot;
  const send = (message, status = 200) =>
    transport("transfer", { ...open, message }, "agent", status);
  const begin = {
    kind: "begin",
    plan: open.message.plan,
    source_snapshot: "fixture",
    captured_at: new Date().toISOString(),
  };
  const ack = (sequence) => ({ kind: "ack", sequence });
  await send(begin, 409);
  await send(ack(0), 409);
  let page = await send(open.message);
  assert.deepEqual(await send(open.message), page);
  await send(ack(1), 409);
  const keys = [];
  for (let i = 0; i < 11; i++) {
    assert.equal(page.message.sequence, i);
    assert.equal(page.message.last, i === 10);
    assert(Buffer.byteLength(JSON.stringify(page)) <= 524288);
    keys.push(...Object.keys(page.message.known));
    page = await send(ack(i));
    if (i === 0 || i === 10) assert.deepEqual(await send(ack(i)), page);
  }
  assert.equal(new Set(keys).size, 10002);
  await send(begin);
  const batch = { kind: "batch", sequence: 0, rows: [], unchanged: [keys[0]] };
  await send({ ...batch, unchanged: [keys[0], keys[0]] }, 400);
  await send(batch);
  await send(batch);
  await send({ ...batch, sequence: 1 }, 409);
  await send({ kind: "finish", rows: 1, batches: 1, row_bytes: 4 }, 409);
  await send({ kind: "abort", code: "source_unavailable" });
  assert.equal((await state(large, job.id)).state, "failed");
  assert.equal((await get(large)).mirror.published_run_id, first);
  assert.equal(
    sql(`SELECT count(*) FROM metadata.sync_staging WHERE run_id='${job.id}'`),
    "0",
  );
}
