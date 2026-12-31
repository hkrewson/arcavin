import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

// The disposable agent is stopped until the second job is locked. Its normal
// SKIP LOCKED poll can only claim the first job until we commit this session.
async function holdJob(db, run, body) {
  const gate = spawn("docker", [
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
  ]);
  let out = "";
  gate.stdout.on("data", (b) => (out += b));
  const closed = new Promise((resolve) => gate.on("close", resolve));
  gate.stdin
    .write(`BEGIN; SET LOCAL lock_timeout='3s'; SET LOCAL idle_in_transaction_session_timeout='30s';
 SELECT 'locked' FROM metadata.agent_jobs j JOIN metadata.sync_runs r ON j.id=r.agent_job_id WHERE r.id='${run}' AND j.status='pending' FOR UPDATE OF j;\n`);
  try {
    await waitFor(() => out.includes("locked"), "Second read was not gated");
    await body();
  } finally {
    gate.stdin.end("COMMIT;\n");
    assert.equal(await closed, 0, "Job gate failed");
  }
}

// Separate mirror pairs keep retained, absent rows from earlier cases out of reports.
export function cases(connector) {
  return (connector === "sqlite" ? [false, true] : [false]).flatMap((replace) =>
    ["series", "volumes"].map((first) => ({
      first,
      replace,
      prefix: (replace ? "swap_" : "edit_") + first + "_",
    })),
  );
}
export async function runBaseline(
  ctx,
  {
    connector,
    pair,
    edit,
    parent,
    child,
    latest,
    capture,
    series,
    volumes,
    first,
    replace,
  },
) {
  const { sql, path, root } = ctx;
  const { post, tick } = snapshotHarness({
    ...ctx,
    workerSettings: ["ARCAVIN_MIRROR_PAIRS=true"],
  });
  const members = [parent, child];
  // Measure leases and receipts using a single clock, independently of the
  // capture timestamps supplied by the connectors.
  sql(`CREATE TABLE IF NOT EXISTS public.read_events(job uuid,status text,at timestamptz);
 CREATE OR REPLACE FUNCTION public.record_read() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
 BEGIN INSERT INTO public.read_events VALUES(NEW.id,NEW.status,clock_timestamp()); RETURN NEW; END $$;
 CREATE OR REPLACE TRIGGER trace_read AFTER UPDATE OF status ON metadata.agent_jobs FOR EACH ROW WHEN (NEW.status IN ('running','complete') AND NEW.status<>OLD.status) EXECUTE FUNCTION public.record_read();`);
  const checkpoint = () =>
    createHash("sha256")
      .update(
        sql(
          `SELECT m.table_id,m.published_run_id,m.published_at,m.captured_at,to_jsonb(r) FROM metadata.mirrors m JOIN metadata.mirror_records r USING(table_id) WHERE pair_id='${pair.id}' ORDER BY m.table_id,r.record_id`,
        ),
      )
      .digest("hex");
  const events = (id) =>
    JSON.parse(
      sql(
        `SELECT coalesce(json_agg(json_build_object('member',case when r.table_id='${parent}' then 'series' else 'volumes' end,'status',e.status,'at',e.at) order by e.at),'[]') FROM public.read_events e JOIN metadata.sync_runs r ON r.agent_job_id=e.job WHERE r.pair_run_id='${id}'`,
      ),
    );
  const now = () => sql("SELECT clock_timestamp()");
  function write(change, replace) {
    const transaction = "BEGIN; " + change + " COMMIT;";
    if (connector === "postgresql")
      return edit(
        "SET lock_timeout='2s'; SET statement_timeout='4s'; " + transaction,
      );
    if (connector === "mysql")
      return edit(
        "SET SESSION lock_wait_timeout=2; SET SESSION innodb_lock_wait_timeout=2; " +
          transaction,
      );
    if (replace) return edit("PRAGMA busy_timeout=2000; " + transaction);
    const file = root + "/agent/sample.sqlite";
    chmodSync(file, 0o600);
    const db = new DatabaseSync(file);
    try {
      db.exec("PRAGMA busy_timeout=2000; " + transaction);
    } finally {
      db.close();
      chmodSync(file, 0o400);
    }
  }
  async function refresh({ first, replace, fail = false } = {}) {
    const before = checkpoint();
    const receipt = await post(path + "/sync/pairs/refresh", {
      id: pair.id,
      expected_version: pair.version,
    });
    const id = receipt.pair_run_id;
    const runs = members.map(
      (t) => receipt.members.find((m) => m.table_id === t).id,
    );
    async function reach(state) {
      await waitFor(async () => {
        const run = await latest(parent);
        assert.equal(run.pair_run_id, id);
        if (run.state === state) return true;
        assert(
          ["queued", "extracting", "staged"].includes(run.state),
          run.error ?? run.state,
        );
        tick();
        return false;
      }, "Pair did not reach " + state);
      assert.equal((await latest(child)).state, state);
    }
    let writer;
    if (first) {
      ctx.stopAgent();
      await reach("extracting");
      const other = first === "series" ? 1 : 0;
      await holdJob(ctx.db, runs[other], async () => {
        ctx.runAgent();
        await waitFor(
          () => events(id).length >= 2,
          "First read did not complete",
        );
        assert.deepEqual(
          events(id).map((e) => [e.member, e.status]),
          [
            [first, "running"],
            [first, "complete"],
          ],
        );
        const start = now();
        const timer = performance.now();
        try {
          write(
            `UPDATE ${series} SET title='South'; INSERT INTO ${volumes} VALUES(2,1,40);`,
            replace,
          );
        } catch (e) {
          console.error(
            connector,
            first,
            "writer did not commit",
            Math.round(performance.now() - timer),
            "ms",
          );
          throw e;
        }
        writer = {
          start,
          elapsedMs: Math.round(performance.now() - timer),
          committedBy: now(),
          mode: replace ? "atomic replacement" : "transaction",
        };
        assert.equal(events(id).length, 2);
      });
    }
    await reach("staged");
    const attemptCaptures = runs.map((run) =>
      sql(`SELECT captured_at FROM metadata.sync_runs WHERE id='${run}'`),
    );
    assert(attemptCaptures.every((t) => Number.isFinite(Date.parse(t))));
    const reads = events(id);
    assert.deepEqual(
      reads.map((e) => e.status),
      ["running", "complete", "running", "complete"],
    );
    assert.notEqual(reads[0].member, reads[2].member);
    if (writer) {
      assert(Date.parse(reads[1].at) <= Date.parse(writer.start));
      assert(Date.parse(writer.committedBy) <= Date.parse(reads[2].at));
    }
    assert.equal(checkpoint(), before);
    if (fail)
      sql(
        `UPDATE metadata.sync_runs SET expires_at=now()-interval '1 second' WHERE id='${runs[0]}'`,
      );
    await reach(fail ? "failed" : "published");
    const after = checkpoint();
    if (fail) assert.equal(after, before);
    else assert.notEqual(after, before);
    return {
      attempt: id,
      attemptRuns: runs,
      attemptCaptures,
      reads,
      writer,
      checkpointBefore: before,
      checkpointAfter: after,
    };
  }
  const prefix = (replace ? "replace-" : "edit-") + first + "-";
  const initial = await refresh();
  await capture(prefix + "before", ...initial.attemptRuns, {
    ...initial,
    name: "North",
    count: 1,
  });
  const mixed = await refresh({ first, replace });
  const expected =
    first === "series"
      ? { name: "North", count: 2 }
      : { name: "South", count: 1 };
  await capture(prefix + "mixed", ...mixed.attemptRuns, {
    ...mixed,
    ...expected,
  });
  const failed = await refresh({ fail: true });
  assert.equal(failed.checkpointAfter, mixed.checkpointAfter);
  await capture(prefix + "failed", ...mixed.attemptRuns, {
    ...failed,
    ...expected,
  });
  const fresh = await refresh();
  await capture(prefix + "fresh", ...fresh.attemptRuns, {
    ...fresh,
    name: "South",
    count: 2,
  });
}
