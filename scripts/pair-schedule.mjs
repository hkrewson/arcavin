import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

export async function scheduleChecks(
  ctx,
  { id, parent, child, third, change, read, url },
) {
  const { sql, owner, path, request } = ctx;
  const { get, post, tick, workerArgs } = snapshotHarness({
    ...ctx,
    workerSettings: ["ARCAVIN_MIRROR_PAIRS=true"],
  });
  const root = path + "/sync/pairs";
  const clock = async () => (await get(root)).pairs[0];
  const latest = async (table) => (await get(url(table) + "/sync/runs"))[0];
  const count = () =>
    Number(
      sql(`SELECT count(*) FROM metadata.pair_runs WHERE pair_id='${id}'`),
    );
  const due = () =>
    sql(
      `UPDATE metadata.mirror_pairs SET next_run_at=now()-interval '43 minutes' WHERE id='${id}'`,
    );
  const input = { id, expected_version: 2 };
  const concurrent = () =>
    Promise.all([1, 2].map(() => promisify(execFile)("docker", workerArgs())));
  const advance = async (state, includeThird = false) => {
    await waitFor(async () => {
      const runs = await Promise.all([parent, child].map(latest));
      assert.equal(runs[0].pair_run_id, runs[1].pair_run_id);
      assert.equal(runs[0].state, runs[1].state);
      for (const run of runs) assert.notEqual(run.state, "failed", run.error);
      if (
        runs[0].state === state &&
        (!includeThird || (await latest(third)).state === "published")
      )
        return true;
      tick();
      return false;
    }, "Expected pair " + state);
  };
  const manual = { action: "configure", ...input, cadence: { mode: "manual" } };
  const unpair = { action: "unpair", ...input };
  const original = (await clock()).next_run_at;
  const requests = await Promise.all(
    [1, 2].map(() =>
      request(root + "/refresh", owner, [200, 409], "POST", {
        ...input,
        request_id: randomUUID(),
      }),
    ),
  );
  assert.deepEqual(requests.map((r) => r.status).sort(), [200, 409]);
  assert.equal(count(), 1);
  assert.equal((await clock()).next_run_at, original);
  await change(manual, 409);
  await change(unpair, 409);
  due();
  await concurrent();
  await advance("published");
  assert.equal(count(), 1);
  assert.equal((await clock()).missed_intervals, 3);
  assert.equal((await latest(child)).scheduled, false);

  due();
  const slot = (await clock()).next_run_at;
  tick(["ARCAVIN_MIRROR_PAIRS=false"]);
  assert.equal((await clock()).next_run_at, slot);
  assert.equal(count(), 1);
  sql(
    `UPDATE metadata.mirrors SET next_run_at=now()-interval '1 minute' WHERE table_id='${third}'`,
  );
  await concurrent();
  assert.equal(count(), 2);
  await post(root + "/refresh", input, 409);
  const claimed = await clock();
  assert.equal(claimed.schedule_due_at, slot);
  assert.equal(claimed.missed_intervals, 2);
  assert.equal(Date.parse(claimed.next_run_at) - Date.parse(slot), 60 * 60000);
  for (const table of [parent, child, third]) {
    const run = await latest(table);
    assert.equal(run.scheduled, true);
    assert.equal(run.incremental, table === child);
    assert.equal(Boolean(run.pair_run_id), table !== third);
  }
  await advance("staged");
  // Each tick starts a fresh process. Cross three more slots before commit.
  due();
  const crossed = (await clock()).next_run_at;
  await advance("published", true);
  assert.equal(
    sql(
      `SELECT count(*) FROM metadata.sync_runs r JOIN metadata.agent_jobs j ON j.id=r.agent_job_id JOIN metadata.access_tokens t ON t.id=j.token_id WHERE r.scheduled AND r.pair_run_id IS NOT NULL AND t.schedule_table=r.table_id AND r.token_id=t.id`,
    ),
    "2",
  );
  const done = await clock();
  assert.equal(done.schedule_due_at, slot);
  assert.equal(done.missed_intervals, 5);
  assert.equal(Date.parse(done.next_run_at) - Date.parse(crossed), 60 * 60000);
  await concurrent();
  assert.equal(count(), 2);

  await change(manual);
  assert.equal((await clock()).next_run_at, null);
  tick();
  assert.equal(count(), 2);
  await change({
    ...manual,
    expected_version: 3,
    cadence: { mode: "shared", interval_minutes: 20 },
  });
  assert.equal((await clock()).missed_intervals, 0);
  // A revoked grant must consume the blocked slot without running either member.
  sql(
    `UPDATE metadata.access_tokens SET revoked_at=now() WHERE schedule_table='${child}'`,
  );
  due();
  const blockedSlot = (await clock()).next_run_at;
  await concurrent();
  const blocked = await clock();
  assert.equal(blocked.schedule_due_at, blockedSlot);
  assert.equal(blocked.missed_intervals, 3);
  assert.equal(
    blocked.schedule_blocked_reason,
    "schedule_authorization_unavailable",
  );
  assert.equal(
    Date.parse(blocked.next_run_at) - Date.parse(blockedSlot),
    60 * 60000,
  );
  assert.equal(count(), 2);
  assert.equal((await latest(child)).state, "published");
  assert.equal((await latest(parent)).state, "published");
  due();
  await change({ ...unpair, expected_version: 4 });
  tick();
  assert.equal(count(), 2);
  for (const table of [parent, child]) {
    const saved = await read(table);
    assert.equal(saved.enabled, false);
    assert.equal(saved.next_run_at, null);
  }
  assert.equal((await read(third)).enabled, true);
  console.log(
    "Shared clock, competing workers, manual overlap, independent dispatch, restart, pause and unpair passed.",
  );
}
