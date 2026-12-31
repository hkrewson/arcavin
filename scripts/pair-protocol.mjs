import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { snapshotHarness } from "./snapshot-harness.mjs";

export async function checkPairProtocol(ctx, { change, id, root, shared }) {
  const { docker, agent, transport, sql, sourceId } = ctx;
  const { post, get, tick } = snapshotHarness(ctx);
  docker("stop", agent);
  const poll = (headers) =>
    transport("poll", { protocol_version: 2 }, "agent", 200, {
      headers: { "content-type": "application/json", ...headers },
    });
  const offer = { "arcavin-postgres-pair-snapshot": "1" };
  const setting = {
    action: "set_capture",
    id,
    expected_version: 2,
    capture_mode: "shared_snapshot",
  };
  const current = async () => (await get(root)).pairs[0];
  const history = () =>
    sql(
      `SELECT table_id,published_run_id,published_at,captured_at FROM metadata.mirrors WHERE pair_id='${id}' ORDER BY table_id`,
    );
  const saved = history();
  await change({
    action: "configure",
    id,
    expected_version: 1,
    cadence: shared,
  });
  const old = await current();
  await change({ ...setting, capture_mode: "unknown" }, 400);
  for (const headers of [
    {},
    { "arcavin-snapshot-transfer": "1", "arcavin-postgres-snapshots": "1" },
    { "arcavin-postgres-pair-snapshot": "2" },
    { "arcavin-postgres-pair-snapshot": ["1", "1"] },
  ]) {
    assert.equal((await poll(headers)).pair_snapshot, undefined);
    await change(setting, 409);
  }
  await poll({ "arcavin-mysql-pair-snapshot": "1" });
  await change(setting, 409);
  const advertise = async () => {
    const reply = await poll(offer);
    assert.deepEqual(reply.pair_snapshot, {
      version: 1,
      connectors: ["postgresql"],
    });
    assert.equal(reply.transfer, undefined);
  };
  await advertise();
  const where = `WHERE id=(SELECT agent_id FROM metadata.sources WHERE id='${sourceId}')`;
  sql(
    `UPDATE metadata.agents SET pair_offer_at=now()-interval '31 seconds',last_seen_at=now()-interval '31 seconds' ${where}`,
  );
  await change(setting, 409);
  await advertise();
  sql(`UPDATE metadata.agents SET last_seen_at=clock_timestamp() ${where}`);
  await change(setting, 409);
  await advertise();
  await poll({});
  await change(setting, 409);
  assert.deepEqual(await current(), old);
  await advertise();
  const key = randomUUID();
  const accepted = await change(setting, 200, key);
  assert.equal(accepted.version, 3);
  assert.deepEqual(await change(setting, 200, key), accepted);
  await change(setting, 409);
  const required = { ...old, version: 3, capture_mode: "shared_snapshot" };
  assert.deepEqual(await current(), required);
  const refresh = () =>
    post(root + "/refresh", { id, expected_version: 3 }, 409);
  await refresh();
  await poll({});
  await refresh();
  assert.deepEqual(await current(), required);
  sql(
    `UPDATE metadata.mirror_pairs SET next_run_at=now()-interval '1 minute' WHERE id='${id}'`,
  );
  tick(["ARCAVIN_MIRROR_PAIRS=true", "ARCAVIN_PAIR_SNAPSHOTS=true"]);
  assert.ok((await current()).schedule_blocked_reason);
  assert.equal(
    sql(`SELECT count(*) FROM metadata.pair_runs WHERE pair_id='${id}'`),
    "0",
  );
  await change({
    action: "configure",
    id,
    expected_version: 3,
    cadence: { mode: "manual" },
  });
  assert.equal((await current()).capture_mode, "shared_snapshot");
  assert.equal((await current()).next_run_at, null);
  await change({ ...setting, expected_version: 4, capture_mode: "separate" });
  assert.equal((await current()).capture_mode, "separate");
  assert.equal(history(), saved);
  console.log(
    "Pair capability negotiation, expiry, recovery and blocked dispatch passed.",
  );
}
