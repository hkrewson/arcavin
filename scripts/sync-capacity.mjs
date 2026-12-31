// Runs only inside the disposable agent harness. Persist aggregate measurements only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";

const size = (value) => Buffer.byteLength(JSON.stringify(value));
const limit = 524288;
const table = "capacity_sample";
const reportDir = ".local/p8-01";

// Numeric source values travel as decimal strings in a snapshot.
function encodedRows(n, width, extra) {
  return size(
    Array.from({ length: n }, (_, i) => ({
      id: String(i + 1),
      amount: String(i + 1),
      label: "x".repeat(width + (i ? 0 : extra)),
    })),
  );
}

function sourceFixture(driver, { docker, fixtures, root }) {
  const pg = (q) =>
    docker(
      "exec",
      fixtures.pgHost,
      "psql",
      "-U",
      "postgres",
      "-XAtq",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      q,
    );
  const mysql = (q) => fixtures.mysql("USE sample;" + q);
  const sqlite = (fn) => {
    const file = new DatabaseSync(root + "/agent/sample.sqlite");
    try {
      return fn(file);
    } finally {
      file.close();
    }
  };
  const definition =
    "(id BIGINT PRIMARY KEY,amount BIGINT NOT NULL,label TEXT NOT NULL)";
  if (driver === "postgresql") {
    pg(
      "CREATE TABLE reports." +
        table +
        definition +
        "; GRANT SELECT ON reports." +
        table +
        " TO reader",
    );
    return {
      schema: "reports",
      version: pg("SHOW server_version").split(" ")[0],
      check: () =>
        pg(
          `SELECT count(*),sum(amount),count(*) FILTER(WHERE id<>10002),sum(amount) FILTER(WHERE id<>10002) FROM reports.${table}`,
        )
          .split("|")
          .map(Number),
      seed(n, w, extra) {
        pg(
          `BEGIN; DELETE FROM reports.${table}; INSERT INTO reports.${table} SELECT i,i,repeat('x',${w}+CASE WHEN i=1 THEN ${extra} ELSE 0 END) FROM generate_series(1,${n}) AS i; COMMIT`,
        );
      },
    };
  }
  if (driver === "mysql") {
    mysql("CREATE TABLE " + table + definition + " ENGINE=InnoDB");
    return {
      schema: "sample",
      version: mysql("SELECT VERSION()").split("\n").at(-1),
      check: () =>
        mysql(
          `SELECT count(*),sum(amount),sum(id<>10002),sum(IF(id<>10002,amount,0)) FROM ${table}`,
        )
          .split("\n")
          .at(-1)
          .split("\t")
          .map(Number),
      seed(n, w, extra) {
        mysql(
          `SET SESSION cte_max_recursion_depth=11000; START TRANSACTION; DELETE FROM ${table}; INSERT INTO ${table} WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<${n}) SELECT i,i,repeat('x',${w}+IF(i=1,${extra},0)) FROM seq; COMMIT`,
        );
      },
    };
  }
  sqlite((file) =>
    file.exec(
      "CREATE TABLE " +
        table +
        "(id INTEGER PRIMARY KEY,amount BIGINT NOT NULL,label TEXT NOT NULL)",
    ),
  );
  return {
    schema: "main",
    version: sqlite(
      (file) => file.prepare("SELECT sqlite_version() AS v").get().v,
    ),
    check: () =>
      sqlite((file) =>
        Object.values(
          file
            .prepare(
              `SELECT count(*),sum(amount),count(*) FILTER(WHERE id<>10002) AS c,sum(amount) FILTER(WHERE id<>10002) AS s FROM ${table}`,
            )
            .get(),
        ),
      ),
    seed(n, w, extra) {
      sqlite((file) => {
        file.exec("BEGIN;DELETE FROM " + table);
        const insert = file.prepare("INSERT INTO " + table + " VALUES(?,?,?)");
        for (let i = 1; i <= n; i++)
          insert.run(i, i, "x".repeat(w + (i === 1 ? extra : 0)));
        file.exec("COMMIT");
      });
    },
  };
}

export async function capacityChecks(ctx) {
  const { docker, sql, db, path, owner, request, agent, agentId, restart } =
    ctx;
  const post = (url, body, status = 200, method = "POST") =>
    request(url, owner, status, method, { request_id: randomUUID(), ...body });
  const get = (url) => request(url, owner);
  const lock = readFileSync("Cargo.lock", "utf8");
  const packageVersion = (name) =>
    lock.split(`name = "${name}"\nversion = "`)[1].split('"')[0];
  const report = {
    startedAt: new Date().toISOString(),
    agentVersion: packageVersion("arcavin-agent"),
    connectorVersion: packageVersion("arcavin-connectors"),
    sqliteBindingVersion: packageVersion("libsqlite3-sys"),
    protocol: Number(
      readFileSync("crates/agent-protocol/src/lib.rs", "utf8").match(
        /PROTOCOL_VERSION: u32 = (\d+)/,
      )[1],
    ),
    image: docker("image", "inspect", "arcavin-dev-api", "--format", "{{.Id}}"),
    versions: {},
    runs: [],
  };
  const sqliteId = await request(path + "/sources", owner, 200, "POST", {
    connector: "sqlite",
    agent_id: agentId,
    local_name: "sqlite",
    name: "Capacity SQLite",
  });
  const tick = () =>
    Number(
      docker(
        "run",
        "--rm",
        "--network",
        "arcavin-dev_default",
        "-e",
        "DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/" + db,
        "--entrypoint",
        "sh",
        "arcavin-dev-api",
        "-ec",
        "/usr/local/bin/arcavin-worker --sync-once >&2; cat /sys/fs/cgroup/memory.peak",
      ),
    );
  for (const driver of ["postgresql", "mysql", "sqlite"]) {
    const { schema, seed, version, check } = sourceFixture(driver, ctx);
    report.versions[driver === "sqlite" ? "sqliteFixtureWriter" : driver] =
      version;
    const alias = driver === "postgresql" ? "reportsdb" : "countsdb";
    let source = driver === "sqlite" ? sqliteId : null;
    for (let i = 0; !source && i < 50; i++) {
      source = (await get(path + "/sources")).find(
        (s) => s.local_name === alias,
      )?.id;
      if (!source) await delay(200);
    }
    assert(source, "Missing advertised source " + driver);
    const mirror = await post(path + "/mirrors", {
      name: "Capacity " + driver,
      source_id: source,
      source_table: { schema, table },
    });
    const url = path + "/tables/" + mirror.id;
    const physical = "workspace.t_" + mirror.id.replaceAll("-", "");
    let retained = 0,
      view,
      amount,
      annotation,
      record,
      overhead,
      incremental = false;
    async function totals() {
      const result = await request(
        view + "/dashboard/export",
        owner,
        200,
        "POST",
        {
          dashboard: { expected_version: 1, panels: [] },
          blocks: [{ kind: "count" }, { kind: "sum", field: amount }],
        },
      );
      return [String(result.summaries[0].records), result.summaries[1].value];
    }
    async function state() {
      const m = (await get(url)).mirror;
      const snapshot = sql(
        `SELECT md5(string_agg(row_to_json(r)::text,',' ORDER BY r.record_id)),
                md5(string_agg(row_to_json(t)::text,',' ORDER BY t.id)),
                count(*) FILTER(WHERE present),sum(t.f_${amount.replaceAll("-", "")}) FILTER(WHERE present)
           FROM metadata.mirror_records r JOIN ${physical} t ON r.record_id=t.id
          WHERE r.table_id='${mirror.id}'`,
      );
      const note = sql(
        `SELECT f_${annotation.replaceAll("-", "")} FROM ${physical} WHERE id='${record}'`,
      );
      assert.equal(note, "Preserved");
      return {
        published: m.published_run_id,
        snapshot,
        note,
        totals: await totals(),
      };
    }
    async function run(label, n, width, extra, fail) {
      assert(width + extra <= 4096);
      seed(n, width, extra);
      const [count, total, filtered, subtotal] = check();
      assert.deepEqual([count, total], [n, (n * (n + 1)) / 2]);
      if (n === 10002)
        assert.deepEqual([filtered, subtotal], [10001, 50015001]);
      const rowBytes = encodedRows(n, width, extra);
      const previous = fail ? await state() : null;
      // A new agent process gives this case its own RSS high-water mark.
      restart();
      const job = await post(url + "/sync", {});
      assert.equal(job.incremental, incremental);
      let peak = 0,
        stagedBytes = 0,
        stagedRows = 0,
        unchangedBytes = 0,
        final;
      for (let i = 0; i < 20; i++) {
        peak = Math.max(peak, tick());
        const r = (await get(url + "/sync/runs")).find((r) => r.id === job.id);
        if (r.state === "staged") {
          [stagedRows, stagedBytes, unchangedBytes] = sql(
            `SELECT count(*),coalesce(sum(pg_column_size(s)),0),(SELECT pg_column_size(unchanged_ids) FROM metadata.sync_runs WHERE id='${job.id}') FROM metadata.sync_staging s WHERE run_id='${job.id}'`,
          )
            .split("|")
            .map(Number);
        } else if (["published", "failed", "cancelled"].includes(r.state)) {
          final = r;
          break;
        }
        await delay(120);
      }
      assert(final, "Timed out " + driver + " " + label);
      const detail = JSON.parse(
        sql(
          `SELECT json_build_object('ms',round(extract(epoch from (r.finished_at-r.created_at))*1000),'result',j.result,'operation',j.operation) FROM metadata.sync_runs r JOIN metadata.agent_jobs j ON j.id=r.agent_job_id WHERE r.id='${job.id}'`,
        ),
      );
      const rss = Number(
        docker("exec", agent, "cat", "/proc/1/status").match(
          /VmHWM:\s+(\d+)/,
        )[1],
      );
      assert(peak > 0 && rss > 0);
      const output = detail.result;
      if (output.kind === "snapshot") {
        const { unchanged, ...body } = output;
        overhead = size({ ...body, rows: [] }) - 2;
      }
      const data = {
        driver,
        mode: incremental ? "incremental" : "full",
        label,
        rows: n,
        total,
        ...(n === 10002 ? { filtered, subtotal } : {}),
        rowBytes,
        candidateBytes: rowBytes + overhead,
        requestBytes: size(detail.operation),
        resultBytes: size(output),
        elapsedMs: detail.ms,
        agentPeakKiB: rss,
        workerPeakBytes: peak,
        stagedRows,
        stagedBytes,
        unchangedBytes,
        outcome: final.error ?? final.state,
      };
      console.log(
        driver,
        data.mode,
        label,
        data.outcome,
        data.candidateBytes,
        data.resultBytes,
      );
      assert.equal(
        final.state,
        fail ? "failed" : "published",
        driver + " " + label + " " + final.error,
      );
      assert.equal(
        sql(
          `SELECT count(*) FROM metadata.sync_staging WHERE run_id='${job.id}'`,
        ),
        "0",
      );
      if (fail) {
        assert.equal(final.error, "result_too_large");
        assert.equal(unchangedBytes, 0);

        const current = await state();
        assert.deepEqual(current, previous);
        data.dashboard = current.totals.map(Number);
        assert.equal(stagedRows, 0);
      } else {
        assert(unchangedBytes > 0, "Missing staging measurement");
        assert.equal(final.record_count, n);
        assert.equal(output.kind, "snapshot");
        assert.equal(output.rows.length, stagedRows);
        assert.equal(output.rows.length + (output.unchanged?.length ?? 0), n);
        assert(data.resultBytes <= limit);
        if (!incremental) assert.equal(data.resultBytes, data.candidateBytes);
        if (!view) {
          const t = await get(url);
          amount = t.fields.find((f) => f.source_column === "amount").id;
          const updated = await post(
            url + "/fields",
            {
              expected_version: t.version,
              name: "Annotation",
              kind: "text",
              options: [],
            },
            201,
          );
          annotation = updated.fields.find((f) => f.name === "Annotation").id;
          const row = (await get(url + "/records")).records.find(
            (r) => String(r.values[amount]) === "1",
          );
          record = row.id;
          await post(
            url + "/records/" + record,
            {
              expected_revision: row.revision,
              values: { [annotation]: "Preserved" },
            },
            200,
            "PATCH",
          );
          const definition = await post(path + "/views", {
            name: "Totals " + driver,
            table_id: mirror.id,
            expected_version: 0,
            layout: { hidden: [], sorts: [], filters: [] },
          });
          view = path + "/views/" + definition.id;
        }
        const current = await state();
        data.dashboard = current.totals.map(Number);
        assert.equal(current.published, job.id);
        assert.deepEqual(current.snapshot.split("|").slice(-2).map(Number), [
          n,
          (n * (n + 1)) / 2,
        ]);
        // Unfiltered dashboards include absent records from earlier publications.
        retained = Math.max(n, retained);
        assert.deepEqual(current.totals, [
          String(retained),
          String((retained * (retained + 1)) / 2),
        ]);
      }
      if (label.includes("rows") || label === "large")
        assert(data.candidateBytes < limit);
      if (label === "below-bytes") assert(data.candidateBytes < limit);
      if (label === "over-bytes") assert(data.candidateBytes > limit);
      if (label === "repeat" && incremental) assert.equal(stagedRows, 0);

      report.runs.push(data);
    }
    for (incremental of [false, true]) {
      if (incremental) {
        const m = (await get(url)).mirror;
        await post(
          url + "/sync",
          {
            expected_version: m.version,
            enabled: true,
            interval_minutes: null,
            incremental: true,
          },
          200,
          "PATCH",
        );
      }
      await run("seed", 3, 1, 0, false);
      await run("below-rows", 999, 1, 0, false);
      await run("at-rows", 1000, 1, 0, false);
      await run("repeat", 1000, 1, 0, false);
      await run("over-rows", 1001, 1, 0, true);
      await run("large", 10002, 1, 0, true);
      await run("wide", 130, 3950, 0, false);
      const count = 132;
      const wide = (label, rowBytes, fail) => {
        const payload = rowBytes - encodedRows(count, 0, 0);
        return run(
          label,
          count,
          Math.floor(payload / count),
          payload % count,
          fail,
        );
      };
      if (driver === "postgresql") {
        // The running guard counts objects only. Add brackets and commas back.
        const atReserve = limit - 4096 + count + 1;
        await wide("at-reserve", atReserve, false);
        await wide("over-reserve", atReserve + 1, true);
      }
      // Straddle the complete result limit, including snapshot metadata.
      await wide("below-bytes", limit - 64 - overhead, driver === "postgresql");
      await wide("over-bytes", limit + 64 - overhead, true);
      await run("recovery", 130, 3950, 0, false);
    }
  }
  mkdirSync(reportDir, { recursive: true });
  writeFileSync(
    reportDir + "/baseline.json",
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(report.runs.length + " capacity cases passed.");
}
