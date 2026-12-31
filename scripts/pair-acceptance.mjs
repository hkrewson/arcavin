import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

export async function pairAcceptance(
  ctx,
  { parent, child, read, url, change, create },
) {
  const { sql, sourceSql, path, db } = ctx;
  const { get, post, tick } = snapshotHarness({
    ...ctx,
    workerSettings: ["ARCAVIN_MIRROR_PAIRS=true"],
  });
  const root = path + "/sync/pairs";
  const pair = async () => (await get(root)).pairs[0];
  const members = [parent, child];
  const history = (id) => get(url(id) + "/sync/runs");
  const latest = async () =>
    Promise.all(members.map(async (id) => (await history(id))[0]));
  const ids = () =>
    Promise.all(members.map(async (id) => (await read(id)).published_run_id));
  const field = async (id, name) =>
    (await get(url(id))).fields.find((f) => f.source_column === name).id;
  const pages = await field(child, "pages");
  const view = await post(path + "/views", {
    table_id: child,
    name: "Volume totals",
    expected_version: 0,
    layout: { hidden: [], filters: [], sorts: [] },
  });
  const panels = [
    { group_by: await field(child, "series_id") },
    {
      group_by: await field(parent, "id"),
      parent_relationship: create.relationship_id,
    },
  ].map((axis) => ({
    wide: true,
    config: {
      ...axis,
      measure: pages,
      chart: {
        title: "Pages",
        metric: "sum",
        order: "high",
        style: "bars",
        showValues: true,
      },
    },
  }));
  const source = () =>
    JSON.parse(
      sourceSql(
        "SELECT json_agg(json_build_array(id,n,total) ORDER BY id) FROM (SELECT s.id,count(*) n,sum(v.pages) total FROM series s JOIN volumes v ON s.id=v.series_id GROUP BY s.id) g",
      ),
    );
  async function check(expected, paired = true) {
    const data = await ctx.request(
      path + "/views/" + view.id + "/dashboard/export",
      ctx.owner,
      200,
      "POST",
      {
        dashboard: { expected_version: 1, filters: [], panels },
        blocks: [{ kind: "count" }, { kind: "sum", field: pages }],
      },
    );
    assert.equal(data.charts.length, 2);
    assert.equal(data.charts[1].grouped.paired_publication, paired);
    for (const { grouped } of data.charts) {
      assert(!grouped.truncated);
      assert.deepEqual(
        grouped.groups
          .map((g) => [Number(g.key), g.records, Number(g.values.sum)])
          .sort((a, b) => a[0] - b[0]),
        expected,
      );
    }
    assert.deepEqual(
      data.summaries.map((s) => Number(s.value)),
      [1, 2].map((i) => expected.reduce((n, g) => n + g[i], 0)),
    );
  }
  const clean = () =>
    assert.equal(
      sql(
        "SELECT (SELECT count(*) FROM metadata.sync_staging)+(SELECT count(*) FROM metadata.sync_attempts)+(SELECT count(*) FROM metadata.sync_batches)+(SELECT count(*) FROM metadata.sync_runs WHERE state IN ('queued','extracting','staged'))",
      ),
      "0",
    );
  const { id, version } = await change({
    ...create,
    cadence: { mode: "shared", interval_minutes: 1 },
  });
  const first = Date.parse((await pair()).next_run_at);
  const evidence = [];
  const save = (entry) => {
    console.log(JSON.stringify(entry));
    evidence.push(entry);
    mkdirSync(".local/p10-11", { recursive: true });
    writeFileSync(
      ".local/p10-11/intervals.json",
      JSON.stringify(evidence, null, 2) + "\n",
    );
  };
  const start = async () => {
    const receipt = await post(root + "/refresh", {
      id,
      expected_version: version,
    });
    await waitFor(async () => {
      const runs = await latest();
      for (const r of runs) {
        assert.equal(r.pair_run_id, receipt.pair_run_id);
        assert.notEqual(r.state, "failed", r.error);
      }
      if (runs.every((r) => r.state === "staged")) return true;
      tick();
      return false;
    }, "Pair did not stage");
    return receipt.pair_run_id;
  };
  await check(source(), false);
  console.log("First shared slot", new Date(first).toISOString());
  for (let i = 0; i < 3; i++) {
    const due = first + i * 60000;
    assert.equal(Date.parse((await pair()).next_run_at), due);
    const before = await ids();
    const n = (await history(child)).length;
    await delay(Math.max(0, due - Date.now() + 100));
    await waitFor(async () => {
      tick();
      const runs = await latest();
      return runs.every(
        (r, j) => r.id !== before[j] && r.state === "published" && r.scheduled,
      );
    }, "Missing paired publication");
    const runs = await latest(),
      clock = await pair();
    assert.equal(runs[0].pair_run_id, runs[1].pair_run_id);
    assert.equal(runs[0].finished_at, runs[1].finished_at);
    assert.deepEqual(
      runs.map((r) => r.incremental),
      [false, true],
    );
    assert.deepEqual(
      await ids(),
      runs.map((r) => r.id),
    );
    for (const m of members) assert.equal((await history(m)).length, n + 1);
    assert.equal(Date.parse(clock.schedule_due_at), due);
    assert.equal(Date.parse(clock.next_run_at), due + 60000);
    assert.equal(clock.missed_intervals, 0);
    const groups = source();
    await check(groups);
    clean();
    save({
      due: clock.schedule_due_at,
      queued: runs[0].created_at,
      published: runs[0].finished_at,
      next: clock.next_run_at,
      groups,
    });
    if (i === 0) {
      const previous = await ids();
      sourceSql(
        "BEGIN; INSERT INTO series VALUES(2,'South'); INSERT INTO volumes VALUES(2,2,40); COMMIT;",
      );
      const run = await start();
      sql(
        `UPDATE metadata.sync_runs SET expires_at=now()-interval '1 second' WHERE pair_run_id='${run}' AND table_id='${parent}'`,
      );
      tick();
      const failed = await latest();
      assert(
        failed.every((r) => r.state === "failed" && r.pair_run_id === run),
      );
      assert.deepEqual(await ids(), previous);
      await check(groups);
      clean();
      assert.notDeepEqual(source(), groups);
      save({
        failure: failed.map((r) => r.error),
        retained: groups,
        source: source(),
      });
    }
    if (i === 1) sourceSql("UPDATE volumes SET pages=pages+5 WHERE id=2");
  }
  const { ARCAVIN_ACCEPTANCE_ARCHIVE: archive, ARCAVIN_BACKUP_KEY: key } =
    process.env;
  if (archive) {
    assert(key && /^arcavin_identity_test_[0-9a-f]+$/.test(db));
    sourceSql("UPDATE volumes SET pages=999 WHERE id=2");
    await start();
    assert(Number(sql("SELECT count(*) FROM metadata.sync_staging")) > 0);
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
    console.log("Encrypted staged pair archived.");
  }
}
