import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { integerEditor } from "./integer-snapshots.mjs";
import {
  snapshotHarness,
  publishedChecks,
  waitFor,
  workerPeak,
} from "./snapshot-harness.mjs";

const limit = 524288;
export function fixture(ctx, connector) {
  const pg = connector === "postgresql",
    mysql = connector === "mysql";
  const { edit, payload } = pg
    ? { edit: ctx.sourceSql, payload: (n) => `repeat('x',${n})` }
    : integerEditor(ctx, mysql);
  function read(query) {
    if (pg) return ctx.sourceSql(query).split("|");
    if (mysql) return edit(query).split("\n").at(-1).split("\t");
    const db = new DatabaseSync(ctx.root + "/agent/sample.sqlite", {
      readOnly: true,
    });
    try {
      return Object.values(db.prepare(query).get());
    } finally {
      db.close();
    }
  }
  const key = pg || mysql ? "BIGINT" : "INTEGER";
  const engine = mysql ? "ENGINE=InnoDB" : "";
  const insert = "INSERT INTO large_items ";
  const seq =
    "WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<10002) ";
  edit(`CREATE TABLE large_items(id ${key} PRIMARY KEY, amount INTEGER NOT NULL) ${engine};
 CREATE TABLE wide_items(id ${key} PRIMARY KEY,label TEXT) ${engine};
 ${mysql ? "SET SESSION cte_max_recursion_depth=11000;" + insert + seq : seq + insert}SELECT i,i FROM seq;
 ${pg ? "GRANT SELECT ON large_items,wide_items TO arcavin_source_reader" : ""}`);
  return {
    edit,
    schema: pg ? "public" : mysql ? "sample" : "main",
    version: read(
      pg
        ? "SHOW server_version"
        : mysql
          ? "SELECT VERSION()"
          : "SELECT sqlite_version()",
    )[0],
    wide(n, width, replaceFirst = false) {
      assert(width <= 4096);
      edit(
        `DELETE FROM wide_items; INSERT INTO wide_items SELECT id,${payload(width)} FROM large_items WHERE id<=${n}`,
      );
      // Substituting another single-digit key preserves the exact byte count.
      if (replaceFirst) edit("UPDATE wide_items SET id=0 WHERE id=1");
      assert.deepEqual(
        read(
          "SELECT count(*) AS n,min(length(label)) AS lo,max(length(label)) AS hi FROM wide_items",
        ).map(Number),
        [n, width, width],
      );
    },
    totals: () =>
      read(
        "SELECT count(*) AS n,sum(amount) AS total,sum(CASE WHEN id<10002 THEN 1 ELSE 0 END) AS filtered,sum(CASE WHEN id<10002 THEN amount ELSE 0 END) AS subtotal FROM large_items",
      ).map(Number),
  };
}
function encoded(n, width, changed) {
  return Buffer.byteLength(
    JSON.stringify(
      Array.from({ length: n }, (_, i) => {
        const id = String(i + 1);
        return width
          ? { id, label: (changed && !i ? "y" : "x").repeat(width) }
          : { id, amount: String(i + 1 + Number(changed && !i)) };
      }),
    ),
  );
}
export async function scheduleBaseline(ctx) {
  const { sql, agent, agentId, runAgent, stopAgent, path, docker } = ctx;
  const { post, get, state } = snapshotHarness(ctx);
  const report = { versions: {}, runs: [] };
  for (const connector of ["postgresql", "mysql", "sqlite"]) {
    const source = fixture(ctx, connector);
    report.versions[connector] = source.version;
    const source_id =
      connector === "postgresql"
        ? ctx.sourceId
        : await ctx.request(path + "/sources", ctx.owner, 200, "POST", {
            connector,
            agent_id: agentId,
            local_name: connector,
            name: connector,
          });
    async function create(table) {
      const { id } = await post(path + "/mirrors", {
        name: connector + " " + table,
        source_id,
        source_table: { schema: source.schema, table },
        incremental: false,
        interval_minutes: 15,
      });
      return { id, url: path + "/tables/" + id };
    }
    const small = await create("wide_items"),
      large = await create("large_items");
    const snapshot = async ({ id, url }) => {
      const mirror = (await get(url)).mirror;
      const rows = sql(`SELECT count(*),count(*) FILTER(WHERE present),
 md5(string_agg(row_to_json(m)::text,',' ORDER BY m.record_id)),
 md5(string_agg(row_to_json(w)::text,',' ORDER BY w.id))
 FROM metadata.mirror_records m JOIN workspace.t_${id.replaceAll("-", "")} w ON w.id=m.record_id WHERE m.table_id='${id}'`);
      return {
        published: mirror.published_run_id,
        captured: mirror.captured_at,
        rows,
      };
    };
    async function run(
      target,
      label,
      n,
      width,
      {
        manual = false,
        incremental = false,
        changed = false,
        fail = false,
        retained = 0,
      } = {},
    ) {
      const { id, url } = target;
      const prior = fail ? await snapshot(target) : null;
      const runs = () => get(url + "/sync/runs");
      const before = await runs();
      const rowBytes = encoded(n, width, changed);
      const record = {
        connector,
        label,
        mode: manual
          ? incremental
            ? "manual large incremental"
            : "manual large full"
          : "scheduled standard full",
        rows: n,
        rowBytes,
      };
      // Give each case a fresh agent RSS high-water mark.
      runAgent();
      await waitFor(
        () =>
          sql(
            `SELECT incremental_transfer AND '${connector}'=ANY(snapshot_connectors) FROM metadata.agents WHERE id='${agentId}'`,
          ) === "t",
        "Agent capability unavailable",
      );
      let peak = 0;
      const step = () => {
        peak = Math.max(peak, workerPeak(ctx));
      };
      const next = () =>
        sql(`SELECT next_run_at FROM metadata.mirrors WHERE table_id='${id}'`);
      const original = next();
      if (manual)
        await post(url + "/sync", {
          transfer_version: 1,
          transfer_incremental: incremental,
        });
      else {
        // Skip two missed slots, then check that the next slot stays on the original cadence.
        sql(
          `UPDATE metadata.mirrors SET next_run_at=clock_timestamp()-interval '31 minutes' WHERE table_id='${id}'`,
        );
        record.due = next();
      }
      step();
      const [job] = await runs();
      assert(!before.some((r) => r.id === job.id));
      assert.equal(job.scheduled, !manual);
      assert.equal(job.progress.large_transfer, manual);
      assert.equal(job.incremental, incremental);
      // Transfer agents finish staging asynchronously. Keep the publishing
      // worker stopped until the private rows have been measured.
      if (manual)
        await waitFor(async () => {
          const current = await state(url, job.id);
          assert(
            !["failed", "cancelled"].includes(current.state),
            current.error ?? current.state,
          );
          return current.state === "staged";
        }, "Manual transfer did not stage");
      let final;
      for (let i = 0; i < 35; i++) {
        const current = await state(url, job.id);
        if (["published", "failed", "cancelled"].includes(current.state)) {
          final = current;
          break;
        }
        if (current.state === "staged") {
          const [count, bytes, stored] = sql(
            `SELECT count(*),sum(source_bytes+1)+1,sum(pg_column_size(s)) FROM metadata.sync_staging s WHERE run_id='${job.id}'`,
          )
            .split("|")
            .map(Number);
          assert.equal(count, n);
          assert.equal(bytes, rowBytes);
          record.stagedBytes = stored;
        }
        await delay(120);
        step();
      }
      assert(final, "Run timed out");
      assert.equal(
        final.state,
        fail ? "failed" : "published",
        final.error ?? final.state,
      );
      if (fail) {
        assert.equal(final.error, "result_too_large");
        assert.deepEqual(await snapshot(target), prior);
        assert.equal(record.stagedBytes, undefined);
        record.publicationPreserved = true;
        record.stagedBytes = 0;
      } else {
        assert.equal((await get(url)).mirror.published_run_id, job.id);
        assert(record.stagedBytes > 0);
        assert.equal(final.record_count, n);
        record.inserted = final.inserted_count;
        record.updated = final.updated_count;
        record.unchanged = final.unchanged_count;
      }
      assert.equal((await runs()).length, before.length + 1);
      const quality = await get(url + "/sync/quality");
      assert.equal(quality.present, n);
      assert.equal(quality.retained, retained);
      assert.equal(quality.missing_keys, 0);
      assert.equal(quality.duplicate_keys, 0);
      record.present = quality.present;
      record.retained = quality.retained;
      record.nextDue = next();
      if (manual) assert.equal(record.nextDue, original);
      else
        assert.equal(
          sql(
            `SELECT next_run_at>now() AND next_run_at='${record.due}'::timestamptz+interval '45 minutes' FROM metadata.mirrors WHERE table_id='${id}'`,
          ),
          "t",
        );
      Object.assign(
        record,
        JSON.parse(
          sql(
            `SELECT json_build_object('start',created_at,'finish',finished_at,'elapsedMs',round(extract(epoch FROM finished_at-created_at)*1000)) FROM metadata.sync_runs WHERE id='${job.id}'`,
          ),
        ),
      );
      record.workerPeakBytes = peak;
      record.agentPeakKiB = Number(
        docker("exec", agent, "/usr/local/bin/arcavin-runtime", "agent-status").match(
          /VmHWM:\s+(\d+)/,
        )[1],
      );
      assert(record.agentPeakKiB > 0);
      stopAgent();
      record.outcome = final.error ?? final.state;
      record.remaining = Number(
        sql(
          "SELECT (SELECT count(*) FROM metadata.sync_attempts)+(SELECT count(*) FROM metadata.sync_batches)+(SELECT count(*) FROM metadata.sync_staging)",
        ),
      );
      assert.equal(record.remaining, 0);
      report.runs.push(record);
      console.log(connector, label, rowBytes, record.outcome);
      return final;
    }
    source.wide(35, 10);
    assert.equal((await run(small, "initial", 35, 10)).inserted_count, 35);
    source.edit("UPDATE wide_items SET label='yyyyyyyyyy' WHERE id=1");
    const refresh = await run(small, "refresh", 35, 10, { changed: true });
    assert.equal(refresh.updated_count, 1);
    assert.equal(refresh.unchanged_count, 34);
    source.wide(150, 3400, true);
    assert(encoded(150, 3400, false) < limit);
    await run(small, "below byte limit", 150, 3400, { retained: 1 });
    source.wide(150, 3500, true);
    assert(encoded(150, 3500, false) > limit);
    await run(small, "above byte limit", 150, 3500, {
      fail: true,
      retained: 1,
    });
    await run(small, "wide recovery", 150, 3500, { manual: true, retained: 1 });
    assert(encoded(10002, 0, false) < limit);
    const full = await run(large, "baseline", 10002, 0, { manual: true });
    assert.equal(full.inserted_count, 10002);
    const { all, filtered, checkNote } = await publishedChecks({
      ...ctx,
      post,
      get,
      large: large.url,
    });
    const verify = async (expected) => {
      const totals = [...(await all()), ...(await filtered())];
      assert.deepEqual(totals, expected);
      checkNote();
      report.runs.at(-1).dashboard = totals;
    };
    const baseline = source.totals();
    assert.deepEqual(baseline, [10002, 50025003, 10001, 50015001]);
    await verify(baseline);
    source.edit("UPDATE large_items SET amount=amount+1 WHERE id=1");
    const edited = source.totals();
    assert.deepEqual(edited, [10002, 50025004, 10001, 50015002]);
    await run(large, "above row limit", 10002, 0, {
      changed: true,
      fail: true,
    });
    await verify(baseline);
    const recovery = await run(large, "incremental recovery", 10002, 0, {
      manual: true,
      incremental: true,
      changed: true,
    });
    assert.equal(recovery.updated_count, 1);
    assert.equal(recovery.unchanged_count, 10001);
    await verify(edited);
  }
  mkdirSync(".local/p9-01", { recursive: true });
  writeFileSync(
    ".local/p9-01/baseline.json",
    JSON.stringify(report, null, 2) + "\n",
  );
}
