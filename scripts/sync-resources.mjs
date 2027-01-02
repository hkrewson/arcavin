import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, writeFileSync } from "node:fs";
import { snapshotHarness, workerPeak } from "./snapshot-harness.mjs";

const execute = promisify(execFile);
const tables = ["large_items", "wide_items"];
const rows = 10002;
const bytes = 10000000;

// Sample only the two disposable relations. Bound the observation window even on failure.
export async function sampleLocks(db, count = 2) {
  const { stdout } = await execute("docker", [
    "compose",
    "exec",
    "-T",
    "source",
    "psql",
    "-U",
    "source_bootstrap",
    "-d",
    db,
    "-qAt",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    `
 CREATE TEMP TABLE samples(t timestamptz,a boolean,b boolean);
 DO $$ DECLARE deadline timestamptz:=clock_timestamp()+interval '12 seconds';
 x boolean; y boolean; seen_x boolean:=false; seen_y boolean:=false;
 BEGIN WHILE clock_timestamp()<deadline LOOP
 SELECT count(*) FILTER(WHERE relation='large_items'::regclass)>0,
 count(*) FILTER(WHERE relation='wide_items'::regclass)>0 INTO x,y
 FROM pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database())
 AND mode='AccessShareLock' AND granted AND pid<>pg_backend_pid();
 INSERT INTO samples VALUES(clock_timestamp(),x,y);
 seen_x:=seen_x OR x; seen_y:=seen_y OR y;
 EXIT WHEN seen_x AND (${count} = 1 OR seen_y) AND NOT x AND NOT y;
 PERFORM pg_sleep(0.001);
 END LOOP; END $$;
 WITH s AS (SELECT *,lag(t) OVER (ORDER BY t) AS prev,lead(t) OVER (ORDER BY t) AS following FROM samples)
 SELECT json_build_object('overlapSamples',count(*) FILTER(WHERE a AND b),
 'maxGapMs',extract(epoch FROM max(t-prev))*1000,
 ${["a", "b"]
   .map(
     (field, i) => `'${tables[i]}Ms',json_build_array(
  extract(epoch FROM (max(t) FILTER(WHERE ${field}) - min(t) FILTER(WHERE ${field})))*1000,
  extract(epoch FROM (max(following) FILTER(WHERE ${field}) - min(prev) FILTER(WHERE ${field})))*1000)`,
   )
   .join(",")})
 FROM s`,
  ]);
  return JSON.parse(stdout);
}
export function seedWideTables(sourceSql) {
  const spare =
    bytes -
    Buffer.byteLength(
      JSON.stringify(
        Array.from({ length: rows }, (_, i) => ({
          id: String(i + 1),
          amount: String(i + 1),
          label: "",
        })),
      ),
    );
  for (const table of tables) {
    sourceSql(`CREATE TABLE ${table}(id bigint PRIMARY KEY,amount integer NOT NULL,label text);
 INSERT INTO ${table} SELECT i,i,repeat('x',${Math.floor(spare / rows)}+ (i<=${spare % rows})::int) FROM generate_series(1,${rows}) i;
 GRANT SELECT ON ${table} TO arcavin_source_reader`);
  }
}

export async function resourceChecks(context) {
  const {
    path,
    sql,
    docker,
    sourceSql,
    sourceDb,
    sources,
    agents,
    transport,
    prepare,
    stop,
  } = context;
  const { get, post, state, staged } = snapshotHarness(context);
  seedWideTables(sourceSql);
  const urls = [];
  for (const [i, table] of tables.entries()) {
    const mirror = await post(path + "/mirrors", {
      name: "Stock " + (i + 1),
      source_id: sources[i],
      source_table: { schema: "public", table },
      incremental: false,
    });
    urls.push(path + "/tables/" + mirror.id);
  }
  const worker = () => workerPeak(context);
  const storage = () =>
    JSON.parse(
      sql(
        `SELECT json_build_object('rows',count(*),'tupleBytes',coalesce(sum(pg_column_size(s)),0),'relationBytes',pg_total_relation_size('metadata.sync_staging'),'batches',(SELECT count(*) FROM metadata.sync_batches),'attempts',(SELECT count(*) FROM metadata.sync_attempts)) FROM metadata.sync_staging s`,
      ),
    );
  const report = {
    postgres: sourceSql("SHOW server_version"),
    rowsPerMirror: rows,
    encodedBytesPerMirror: bytes,
    before: storage(),
    runs: [],
  };
  const roles = ["agent", "peer"];
  const published = [];
  for (const scenario of ["full", "incremental", "cancel"]) {
    console.log(scenario);
    for (const role of roles) {
      prepare(role);
      await transport("poll", { protocol_version: 2 }, role, 200, {
        headers: {
          "content-type": "application/json",
          "arcavin-snapshot-transfer": "1",
          "arcavin-postgres-snapshots": "1",
          "arcavin-incremental-transfer": "1",
        },
      });
    }
    const jobs = await Promise.all(
      urls.map((url) =>
        post(url + "/sync", {
          transfer_version: 1,
          transfer_incremental: scenario === "incremental",
        }),
      ),
    );
    for (const job of jobs)
      assert.equal(job.incremental, scenario === "incremental");
    const preparePeakBytes = [worker(), worker()];
    const start = performance.now();
    const [locks] = await Promise.all([
      sampleLocks(sourceDb),
      ...agents.map((agent) => execute("docker", ["start", agent])),
    ]);
    console.log(locks);
    for (const table of tables) {
      const [lower, upper] = locks[table + "Ms"];
      assert(lower > 0 && upper > lower, "Incomplete lock sample");
    }
    const sizes = await Promise.all(
      urls.map((url, i) => staged(url, jobs[i].id, rows)),
    );
    assert.deepEqual(sizes, [bytes, bytes]);
    const captureToStagedMs = Math.round(performance.now() - start);
    const agentPeakKiB = agents.map((agent) =>
      Number(
        docker("exec", agent, "/usr/local/bin/arcavin-runtime", "agent-status").match(
          /VmHWM:\s+(\d+)/,
        )[1],
      ),
    );
    agents.forEach(stop);
    const growth = jobs.map(({ id }) =>
      JSON.parse(
        sql(
          `SELECT json_agg(total ORDER BY sequence) FROM (SELECT sequence,sum(staging_bytes) OVER(ORDER BY sequence) total FROM metadata.sync_batches WHERE run_id='${id}') b`,
        ),
      ),
    );
    for (const values of growth) assert(values.at(-1) <= 16000000 - 524288);
    const both = storage();
    assert.equal(both.rows, rows * 2);
    const publicationPeakBytes = [],
      cleanup = [];
    for (let i = 0; i < 2; i++) {
      if (scenario === "cancel")
        await post(urls[i] + "/sync/cancel", { run_id: jobs[i].id });
      else publicationPeakBytes.push(worker());
      cleanup.push(storage());
      assert.equal(cleanup[i].rows, rows * (1 - i));
      assert.equal(cleanup[i].attempts, 1 - i);
    }
    assert.equal(cleanup[1].batches, 0);
    for (const [i, url] of urls.entries()) {
      const run = await state(url, jobs[i].id);
      assert.equal(
        run.state,
        scenario === "cancel" ? "cancelled" : "published",
        run.error ?? run.state,
      );
      if (scenario !== "cancel") published[i] = run.id;
      assert.equal((await get(url)).mirror.published_run_id, published[i]);
    }
    report.runs.push({
      scenario,
      preparePeakBytes,
      locks,
      captureToStagedMs,
      agentPeakKiB,
      cumulativeStagingBytes: growth,
      both,
      publicationPeakBytes,
      cleanup,
    });
  }
  assert(
    report.runs.some((run) => run.locks.overlapSamples > 0),
    "No simultaneous source reads observed",
  );
  mkdirSync(".local/p8-10", { recursive: true });
  writeFileSync(
    ".local/p8-10/resources.json",
    JSON.stringify(report, null, 2) + "\n",
  );
}
