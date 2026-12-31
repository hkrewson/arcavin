import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { snapshotHarness, workerPeak, waitFor } from "./snapshot-harness.mjs";
import { sampleLocks, seedWideTables } from "./sync-resources.mjs";

export async function sustainedChecks(context) {
  const { sql, sourceSql, sourceDb, sourceId, peerSource, path, launch } =
    context;
  const { get, post } = snapshotHarness(context);
  const workerSettings = [
    "ARCAVIN_LARGE_SCHEDULES=true",
    "ARCAVIN_POSTGRES_SNAPSHOTS=true",
  ];
  const storage = () =>
    JSON.parse(
      sql(`SELECT json_build_object(
 'databaseBytes',pg_database_size(current_database()),
 'stagingBytes',pg_total_relation_size('metadata.sync_staging'),
 'rows',(SELECT count(*) FROM metadata.sync_staging),
 'batches',(SELECT count(*) FROM metadata.sync_batches),
 'attempts',(SELECT count(*) FROM metadata.sync_attempts))`),
    );
  seedWideTables(sourceSql);
  launch("agent");
  launch("peer");
  await waitFor(
    () =>
      sql(
        `SELECT count(*) FROM metadata.agents a JOIN metadata.sources s ON s.agent_id=a.id WHERE s.id IN ('${sourceId}','${peerSource}') AND a.incremental_transfer`,
      ) === "2",
    "Agent offers missing",
  );
  const create = async (table, small = false) => {
    const mirror = await post(path + "/mirrors", {
      source_id: small ? peerSource : sourceId,
      source_table: { schema: "public", table },
      name: "Stock " + table,
      incremental: false,
      interval_minutes: 15,
      schedule_transfer: small ? "standard" : "large",
    });
    return { ...mirror, url: path + "/tables/" + mirror.id, table };
  };
  const small = await create("inventory", true);
  const large = [];
  const report = {
    postgres: sourceSql("SHOW server_version"),
    before: storage(),
    cycles: [],
  };
  for (const count of [0, 1, 2]) {
    if (count === 1) large.push(await create("large_items"));
    if (count === 2) large.push(await create("wide_items"));
    const modes = count
      ? ["full", "edit", "unchanged"]
      : Array(3).fill("standard");
    for (const mode of modes) {
      for (const m of large) {
        const current = (await get(m.url)).mirror;
        if (current.incremental !== (mode !== "full"))
          await post(
            m.url + "/sync",
            {
              expected_version: current.version,
              enabled: true,
              interval_minutes: 15,
              incremental: mode !== "full",
              schedule_transfer: "large",
            },
            200,
            "PATCH",
          );
        if (mode === "edit")
          sourceSql(`UPDATE ${m.table} SET amount=amount+1 WHERE id=1`);
      }
      const mirrors = [...large, small];
      const previous = await Promise.all(
        mirrors.map(async (m) => (await get(m.url)).mirror.published_run_id),
      );
      const runCounts = await Promise.all(
        mirrors.map(async (m) => (await get(m.url + "/sync/runs")).length),
      );
      const peaks = [],
        staging = [];
      const locks = count ? sampleLocks(sourceDb, count) : null;
      // Force adjacent slots in a deterministic order. The standard mirror competes with the waiting large mirror.
      sql(
        `UPDATE metadata.mirrors SET next_run_at=statement_timestamp()-CASE table_id ${mirrors.map((m, i) => "WHEN '" + m.id + "' THEN interval '" + (mirrors.length - i) + " milliseconds'").join(" ")} END WHERE table_id IN (${mirrors.map((m) => "'" + m.id + "'").join(",")})`,
      );
      for (let step = 0; step < 24; step++) {
        peaks.push(workerPeak({ ...context, workerSettings }));
        const active = sql(
          `SELECT id FROM metadata.sync_runs WHERE scheduled AND transfer_plan IS NOT NULL AND state IN ('extracting','staged')`,
        );
        if (active && !staging.some((s) => s.id === active)) {
          await waitFor(
            () =>
              sql(
                `SELECT state FROM metadata.sync_runs WHERE id='${active}'`,
              ) === "staged",
            "Large staging incomplete",
          );
          const sample = JSON.parse(
            sql(
              `SELECT json_build_object('rows',row_count,'encodedBytes',row_bytes+1,'logicalBytes',(SELECT sum(staging_bytes) FROM metadata.sync_batches WHERE run_id='${active}'),'batches',next_sequence) FROM metadata.sync_attempts WHERE run_id='${active}'`,
            ),
          );
          assert.equal(sample.rows, 10002);
          assert.equal(sample.encodedBytes, 10000000);
          assert(
            sample.logicalBytes > 0 && sample.logicalBytes <= 16000000 - 524288,
          );
          staging.push({ id: active, ...sample });
        }
        const health = await get(path + "/sync/health");
        for (const h of health)
          assert(
            !h.mirror.schedule_check?.blocked_reason &&
              h.mirror.state !== "failed",
            h.latest_error ?? h.mirror.last_error ?? "Schedule blocked",
          );
        if (
          mirrors.every((m, i) => {
            const h = health.find((h) => h.table_id === m.id);
            return (
              h.mirror.state === "published" &&
              h.mirror.published_run_id !== previous[i]
            );
          })
        )
          break;
      }
      const sample = await locks;
      if (sample) assert.equal(sample.overlapSamples, 0);
      assert.equal(staging.length, count);
      const timings = [];
      for (const [i, m] of mirrors.entries()) {
        const history = await get(m.url + "/sync/runs");
        assert.equal(history.length, runCounts[i] + 1);
        const [run] = history;
        assert(
          run.scheduled && run.state === "published" && run.id !== previous[i],
        );
        const check = (await get(m.url)).mirror.schedule_check;
        assert.equal(check.missed_intervals, 0);
        if (m !== small) {
          assert(
            sample[m.table + "Ms"][0] > 0 &&
              sample[m.table + "Ms"][1] > sample[m.table + "Ms"][0],
          );
          assert.equal(run.incremental, mode !== "full");
          assert(staging.some((s) => s.id === run.id));
          if (mode !== "full")
            assert.equal(run.updated_count, mode === "edit" ? 1 : 0);
          const amount =
            "f_" +
            (await get(m.url)).fields
              .find((f) => f.source_column === "amount")
              .id.replaceAll("-", "");
          assert.equal(
            sql(
              `SELECT sum(${amount}) FROM workspace.t_${m.id.replaceAll("-", "")}`,
            ),
            sourceSql(`SELECT sum(amount) FROM ${m.table}`),
          );
        } else assert.equal(run.record_count, 3);
        const due = Date.parse(check.due_at);
        timings.push({
          table: m.table,
          queueMs: Date.parse(run.created_at) - due,
          publishedMs: Date.parse(run.finished_at) - due,
        });
      }
      const after = storage();
      assert.equal(after.rows + after.batches + after.attempts, 0);
      report.cycles.push({
        count,
        mode,
        locks: sample,
        workerPeakBytes: peaks,
        staging: staging.map(({ id, ...metrics }) => metrics),
        timings,
        after,
      });
      console.log(count, mode, timings, after);
    }
  }
  mkdirSync(".local/p9-10", { recursive: true });
  writeFileSync(
    ".local/p9-10/sustained.json",
    JSON.stringify(report, null, 2) + "\n",
  );
}
