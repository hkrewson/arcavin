import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { expect } from "@playwright/test";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

// Confirm the tested transaction is waiting on this connection before
// advancing the other side. A timeout or failed lock must fail the test.
async function overlap(
  { db, sql },
  lock,
  queryPattern,
  request,
  during,
  finish = "",
) {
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
  let pid;
  gate.stdout.on("data", (chunk) => {
    const match = chunk.toString().match(/gate:(\d+)/);
    if (match) pid = Number(match[1]);
  });
  const closed = new Promise((resolve) => gate.on("close", resolve));
  gate.stdin.write(
    `BEGIN; SET LOCAL idle_in_transaction_session_timeout='12s'; ${lock}; SELECT 'gate:'||pg_backend_pid();\n`,
  );
  let pending;
  try {
    await waitFor(() => pid, "Reader barrier did not start");
    pending = request();
    pending.catch(() => {});
    await waitFor(
      () =>
        sql(
          `SELECT EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND ${pid}=ANY(pg_blocking_pids(pid)) AND query LIKE '${queryPattern}')`,
        ) === "t",
      "Expected lock overlap for " + queryPattern,
    );
    during?.();
  } finally {
    gate.stdin.end(finish + " COMMIT;\n");
    assert.equal(
      await closed,
      0,
      "Concurrent catalog read must not wait for the writer",
    );
  }
  return pending;
}

export async function pairedScenario(
  ctx,
  {
    connector,
    page,
    root,
    report,
    panels,
    blocks,
    dash,
    pair,
    edit,
    parent,
    child,
    title,
    url,
    latest,
    p,
    c,
    capture,
  },
) {
  const { path, request, viewer, view, owner, sql, docker } = ctx;
  const { post, get, tick, workerArgs } = snapshotHarness({
    ...ctx,
    workerSettings: ["ARCAVIN_MIRROR_PAIRS=true"],
  });
  const start = async () =>
    post(path + "/sync/pairs/refresh", {
      id: pair.id,
      expected_version: pair.version,
    });
  const initial = [p.mirror.published_run_id, c.mirror.published_run_id];
  const dashboard = {
    publication: { id: dash.id, version: 1 },
    expected_version: 1,
    panels,
    filters: [],
  };
  const download = (status = 200) =>
    request(root + "/dashboard/export", view.token, status, "POST", {
      dashboard,
      blocks,
    });
  const calc = () => get(url(child) + "/calculation");
  async function cache() {
    const worker = docker("run", "-d", ...workerArgs().slice(1, -1));
    try {
      await waitFor(
        async () => (await calc()).state === "current",
        "Formula cache not current",
      );
    } finally {
      docker("stop", "-t", "2", worker);
    }
  }
  async function stage() {
    // A report holding the child must still be able to acquire its parent
    // while pair admission waits for the child, regardless of UUID order.
    const receipt = await overlap(
      ctx,
      `SELECT 1 FROM metadata.catalog_tables WHERE id='${child}' FOR SHARE`,
      "SELECT name,version,dataset_id FROM metadata.catalog_tables%FOR UPDATE",
      start,
      undefined,
      `SELECT 1 FROM metadata.catalog_tables WHERE id='${parent}' FOR SHARE NOWAIT;`,
    );
    await waitFor(async () => {
      const run = await latest(child);
      assert.equal(run.pair_run_id, receipt.pair_run_id);
      assert.notEqual(run.state, "failed", run.error);
      if (run.state === "staged") return true;
      tick();
      return false;
    }, "Pair did not stage");
    return receipt;
  }
  await cache();
  await capture("before", ...initial);
  edit(
    "BEGIN; UPDATE series SET title='South'; INSERT INTO volumes VALUES(2,1,40); COMMIT;",
  );
  const blocked = await stage();
  await capture("staged", ...initial);
  sql(
    `UPDATE metadata.sync_runs SET expires_at=now()-interval '1 second' WHERE pair_run_id='${blocked.pair_run_id}' AND table_id='${parent}'`,
  );
  tick();
  assert.equal((await latest(parent)).state, "failed");
  await cache();
  await capture("failed", ...initial);
  const baseline = await calc();
  const retry = await stage();
  const next = [parent, child].map(
    (id) => retry.members.find((m) => m.table_id === id).id,
  );
  // Hold the viewer after its repeatable-read snapshot starts and before
  // it takes the catalog locks that would delay publication.
  const previous = await overlap(
    ctx,
    `SELECT 1 FROM metadata.access_tokens WHERE principal_id='${viewer.id}' FOR UPDATE`,
    "%FOR SHARE OF t,m,p%",
    download,
    tick,
  );
  assert.deepEqual(
    previous.charts[0].grouped.groups.map((g) => [
      g.key,
      g.records,
      Number(g.values.sum),
    ]),
    [["North", 1, 100]],
  );
  assert.deepEqual(
    previous.summaries.map((s) => s.value),
    ["1", "200"],
  );
  assert.equal(previous.charts[0].grouped.paired_publication, false);
  assert.equal((await latest(child)).state, "published");
  const pending = await calc();
  assert.equal(pending.state, "pending");
  assert(pending.generation > baseline.generation);
  const fresh = await download();
  assert.equal(fresh.summaries[1].calculation_pending, true);
  assert.deepEqual(
    fresh.summaries.map((s) => s.value),
    ["2", "280"],
  );
  assert.equal(fresh.charts[0].grouped.paired_publication, true);
  assert.equal(
    new Set(fresh.charts[0].grouped.mirrors.map((m) => m.published_at)).size,
    1,
  );
  await capture("recovered", ...next);
  await expect(
    page.getByRole("region", { name: "View summaries" }),
  ).toContainText("Calculated live");
  await cache();
  assert.equal((await download()).summaries[1].calculation_pending, false);
  await capture("cached", ...next);
  await expect(
    page.getByRole("region", { name: "View summaries" }),
  ).not.toContainText("Calculated live", { timeout: 18000 });
  await request(path + "/acl", owner, 204, "POST", {
    operation: "rule",
    principal_id: viewer.id,
    table_id: parent,
    field_id: title,
    level: 0,
  });
  await request(report, view.token, 403);
  await request(root + "/dashboard", view.token, 403, "POST", dashboard);
  await download(403);
  await expect(page.getByText(/This publication is unavailable/)).toBeVisible({
    timeout: 18000,
  });
  await expect(
    page.getByRole("button", { name: "Export dashboard CSV" }),
  ).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("South");
  console.log(
    connector,
    "mid-read commit, live and cached formulas, field revocation and export checks passed.",
  );
}
