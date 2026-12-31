import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, writeFileSync } from "node:fs";
import { snapshotHarness, workerPeak, waitFor } from "./snapshot-harness.mjs";
import { sampleLocks, seedWideTables } from "./sync-resources.mjs";

// Observe relation locks from a separate session, including the samples
// immediately before and after each publication.
async function warehouseLocks(db, ids, previous) {
  const [a, b] = ids.map(
    (id) => "'workspace.t_" + id.replaceAll("-", "") + "'::regclass",
  );
  const { stdout } = await promisify(execFile)("docker", [
    "compose",
    "exec",
    "-T",
    "database",
    "psql",
    "-XqAt",
    "-U",
    "arcavin_bootstrap",
    "-d",
    db,
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    `
 CREATE TEMP TABLE samples(t timestamptz,a boolean,b boolean);
 DO $$ DECLARE deadline timestamptz:=clock_timestamp()+interval '25 seconds';
 BEGIN LOOP
 INSERT INTO samples SELECT clock_timestamp(),count(*) FILTER(WHERE relation=${a})>0,count(*) FILTER(WHERE relation=${b})>0
 FROM pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database())
 AND mode='RowExclusiveLock' AND granted AND pid<>pg_backend_pid();
 EXIT WHEN clock_timestamp()>deadline OR (SELECT count(*) FROM metadata.sync_runs WHERE scheduled AND state='published')>=${previous + 4};
 PERFORM pg_sleep(0.001);
 END LOOP; END $$;
 WITH s AS (SELECT *,lag(t) OVER (ORDER BY t) AS prev,lead(t) OVER (ORDER BY t) AS following FROM samples)
 SELECT json_build_object('bothSamples',count(*) FILTER(WHERE a AND b),
 'maxGapMs',extract(epoch FROM max(t-prev))*1000,
 ${["a", "b"]
   .map(
     (key, i) => `'${i ? "child" : "parent"}Ms',json_build_array(
  extract(epoch FROM (max(t) FILTER(WHERE ${key}) - min(t) FILTER(WHERE ${key})))*1000,
  extract(epoch FROM (max(following) FILTER(WHERE ${key}) - min(prev) FILTER(WHERE ${key})))*1000)`,
   )
   .join(",")})
 FROM s`,
  ]);
  return JSON.parse(stdout);
}

export async function pairResources(
  ctx,
  { parent, child, create, change, url },
) {
  const { sql, sourceSql, sourceDb, db, path, peerSource, sourceId } = ctx;
  const { get, post } = snapshotHarness(ctx);
  const workerSettings = [
    "ARCAVIN_LARGE_SCHEDULES=true",
    "ARCAVIN_POSTGRES_SNAPSHOTS=true",
    "ARCAVIN_MIRROR_PAIRS=true",
  ];
  seedWideTables(sourceSql);
  ctx.runAgent([], "peer");
  await waitFor(
    () =>
      sql(
        `SELECT incremental_transfer FROM metadata.agents a JOIN metadata.sources s ON s.agent_id=a.id WHERE s.id='${peerSource}'`,
      ) === "t",
    "Peer unavailable",
  );
  const mirror = async (table, large) =>
    (
      await post(path + "/mirrors", {
        source_id: large ? peerSource : sourceId,
        source_table: { schema: "public", table },
        name: table,
        incremental: false,
        interval_minutes: 15,
        schedule_transfer: large ? "large" : "standard",
      })
    ).id;
  const large = await mirror("large_items", true),
    standard = await mirror("inventory", false);
  const ids = [large, parent, child, standard];
  const storage = () =>
    JSON.parse(
      sql(
        `SELECT json_build_object('rows',(SELECT count(*) FROM metadata.sync_staging),'logicalBatchBytes',(SELECT coalesce(sum(staging_bytes),0) FROM metadata.sync_batches),
 'encodedBytes',(SELECT coalesce(sum(row_bytes+1),0) FROM metadata.sync_attempts),
 'memberRows',(SELECT count(*) FROM metadata.sync_staging s JOIN metadata.sync_runs r ON s.run_id=r.id WHERE table_id IN ('${parent}','${child}')),
 'bytes',(SELECT coalesce(sum(pg_column_size(s)),0) FROM metadata.sync_staging s),'batches',(SELECT count(*) FROM metadata.sync_batches),'attempts',(SELECT count(*) FROM metadata.sync_attempts),'allocatedBytes',pg_total_relation_size('metadata.sync_staging'))`,
      ),
    );
  const report = {
    postgres: sourceSql("SHOW server_version"),
    before: storage(),
    cycles: [],
  };
  const history = (id) => get(url(id) + "/sync/runs");
  for (const paired of [false, true]) {
    if (paired) {
      const token = sql(
        `SELECT token_id FROM metadata.mirrors WHERE table_id='${parent}'`,
      );
      sql(`UPDATE metadata.access_tokens SET session_seen=now() WHERE id='${token}';
 UPDATE metadata.mirrors SET token_id=token_id WHERE table_id IN ('${parent}','${child}');
 UPDATE metadata.access_tokens SET session_seen=NULL WHERE id='${token}'`);
      await change({
        ...create,
        cadence: { mode: "shared", interval_minutes: 15 },
      });
    }
    for (let cycle = 1; cycle <= 3; cycle++) {
      sourceSql(
        `UPDATE series SET title=CASE WHEN title LIKE 'A%' THEN 'B' ELSE 'A' END||id;UPDATE volumes SET series_id=series_id%1000+1;UPDATE large_items SET amount=amount+1 WHERE id=1`,
      );
      const previous = await Promise.all(ids.map(history));
      const done = Number(
        sql("SELECT count(*) FROM metadata.sync_runs WHERE scheduled"),
      );
      const source = sampleLocks(sourceDb, 1);
      const locks = warehouseLocks(db, [parent, child], done);
      locks.catch(() => {});
      source.catch(() => {});
      // Match the Phase 9 order. Both members share the parent slot when paired.
      const offsets = [4, 3, paired ? 3 : 2, 1];
      const clock = Number(
        sql(`WITH independent AS (
 UPDATE metadata.mirrors SET next_run_at=now()-CASE table_id
 ${ids.map((id, i) => `WHEN '${id}' THEN interval '${offsets[i]} milliseconds'`).join(" ")}
 END WHERE pair_id IS NULL AND table_id IN (${ids.map((id) => `'${id}'`).join(",")}) RETURNING table_id), grouped AS (
 UPDATE metadata.mirror_pairs SET next_run_at=now()-interval '3 milliseconds' RETURNING id)
 SELECT floor(extract(epoch from now())*1000);`),
      );
      assert(Number.isFinite(clock));
      const peaks = [],
        staging = [];
      for (let step = 0; step < 24; step++) {
        peaks.push(workerPeak({ ...ctx, workerSettings }));
        const state = sql(
          `SELECT state FROM metadata.sync_runs WHERE table_id='${large}' ORDER BY created_at DESC LIMIT 1`,
        );
        if (state === "extracting")
          await waitFor(
            () =>
              sql(
                `SELECT state FROM metadata.sync_runs WHERE table_id='${large}' ORDER BY created_at DESC LIMIT 1`,
              ) === "staged",
            "Large staging incomplete",
          );
        staging.push(storage());
        if (
          Number(
            sql(
              "SELECT count(*) FROM metadata.sync_runs WHERE scheduled AND state='published'",
            ),
          ) ===
          done + 4
        )
          break;
      }
      const timings = {};
      const runs = [];
      for (const [i, id] of ids.entries()) {
        const list = await history(id);
        const r = list[0];
        runs.push(r);
        assert.equal(list.length, previous[i].length + 1);
        assert.equal(r.state, "published", r.error);
        assert(r.scheduled && !r.incremental);
        assert.equal(r.record_count, [10002, 1000, 1000, 3][i]);
        assert.equal(Boolean(r.pair_run_id), paired && (i === 1 || i === 2));
        if (i === 1 || i === 2) assert.equal(r.updated_count, 1000);
        const due = clock - offsets[i];
        timings[["large", "parent", "child", "standard"][i]] = {
          queueMs: Date.parse(r.created_at) - due,
          publishedMs: Date.parse(r.finished_at) - due,
        };
      }
      if (paired) {
        assert.equal(runs[1].pair_run_id, runs[2].pair_run_id);
        assert.equal(runs[1].finished_at, runs[2].finished_at);
      }
      const warehouse = await locks,
        largeSource = (await source).large_itemsMs;
      if (paired) {
        const [pair] = (await get(path + "/sync/pairs")).pairs;
        assert.equal(pair.missed_intervals, 0);
      }
      for (const id of paired ? [large, standard] : ids) {
        assert.equal(
          (await get(url(id))).mirror.schedule_check.missed_intervals,
          0,
        );
      }
      const after = storage();
      assert.equal(after.rows + after.batches + after.attempts, 0);
      assert(
        staging.some(
          (s) =>
            s.encodedBytes === 10000000 && s.rows >= 10002 && s.batches === 20,
        ),
      );
      if (paired) assert(staging.some((s) => s.memberRows === 2000));
      console.log(paired, cycle, timings, warehouse, largeSource);
      assert(
        largeSource[0] > 0 &&
          warehouse.parentMs[0] > 0 &&
          warehouse.childMs[0] > 0,
      );
      assert.equal(warehouse.bothSamples > 0, paired);
      report.cycles.push({
        paired,
        cycle,
        timings,
        largeSource,
        warehouse,
        workerPeakBytes: peaks,
        staging,
        after,
      });
    }
  }
  mkdirSync(".local/p10-10", { recursive: true });
  writeFileSync(
    ".local/p10-10/resources.json",
    JSON.stringify(report, null, 2) + "\n",
  );
}
