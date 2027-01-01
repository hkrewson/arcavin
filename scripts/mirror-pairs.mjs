import { fixtureFetch } from "./fixture-io.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

export async function pairChecks(ctx) {
  const {
    sourceSql,
    sourceId,
    path,
    view,
    owner,
    request,
    sql,
    otherSourceId,
  } = ctx;
  const { get, post, tick } = snapshotHarness(ctx);
  const root = path + "/sync/pairs";
  const change = (change, status = 200, request_id = randomUUID()) =>
    post(root, { request_id, change }, status);
  const manual = { mode: "manual" },
    shared = { mode: "shared", interval_minutes: 20 };
  assert.deepEqual(await get(root), { enabled: true, pairs: [] });
  await request(root, view.token, 403);
  sourceSql(`CREATE TABLE series(id bigint PRIMARY KEY,title text);
 CREATE TABLE volumes(id bigint PRIMARY KEY,series_id bigint REFERENCES series(id));
 CREATE TABLE notes(id bigint PRIMARY KEY,volume_id bigint REFERENCES volumes(id));
 INSERT INTO series VALUES (1,'North'); INSERT INTO volumes VALUES(1,1); INSERT INTO notes VALUES(1,1);
 GRANT SELECT ON series,volumes,notes TO arcavin_source_reader`);
  const acceptance = process.argv.includes("--pair-acceptance");
  if (acceptance)
    sourceSql("ALTER TABLE volumes ADD COLUMN pages integer NOT NULL DEFAULT 100");
  const resources = process.argv.includes("--pair-resources");
  if (resources) {
    sourceSql(`INSERT INTO series SELECT i,'Series '||i FROM generate_series(2,1000) i;
    INSERT INTO volumes SELECT i,i FROM generate_series(2,1000) i`);
  }
  ctx.runAgent();
  const job = await ctx.enqueue(sourceId, {
    operation: "relationships",
    tables: ["series", "volumes", "notes"].map((table) => ({
      schema: "public",
      table,
    })),
  });
  const inventory = await ctx.result(job);
  assert.equal(inventory.foreign_keys.length, 2);
  const batch = await post(path + "/mirrors/batch", {
    source_id: sourceId,
    discovery_id: job.id,
    incremental: false,
    interval_minutes: 15,
    tables: inventory.tables.map((t) => ({
      name: t.table.table,
      source_table: t.table,
      columns: t.columns.map((source) => ({ source, name: source.name })),
    })),
    relationships: inventory.foreign_keys,
  });
  const table = (name) =>
    batch.table_ids[inventory.tables.findIndex((t) => t.table.table === name)];
  const edge = (name) =>
    batch.relationship_ids[
      inventory.foreign_keys.findIndex((e) => e.parent.table === name)
    ];
  const parent = table("series"),
    child = table("volumes"),
    third = table("notes");
  const url = (id) => path + "/tables/" + id;
  const read = async (id) => (await get(url(id))).mirror;
  const patch = (id, expected_version, options, status = 200) =>
    post(
      url(id) + "/sync",
      { expected_version, enabled: true, interval_minutes: 15, ...options },
      status,
      "PATCH",
    );
  const create = {
    action: "create",
    relationship_id: edge("series"),
    parent_version: 1,
    child_version: 1,
    cadence: manual,
  };
  await change(create, 409);
  for (const id of batch.table_ids)
    await waitFor(async () => {
      const m = await read(id);
      if (m.state === "published") return true;
      assert.notEqual(m.state, "failed", m.last_error);
      tick();
      return false;
    }, "initial publication");
  await request(root, view.token, 403, "POST", {
    request_id: randomUUID(),
    change: create,
  });
  await change({ ...create, relationship_id: randomUUID() }, 404);
  await change({ ...create, cadence: undefined }, 400);
  await change(
    { ...create, cadence: { mode: "shared", interval_minutes: 0 } },
    400,
  );
  await change(
    { ...create, cadence: { mode: "manual", interval_minutes: 2 } },
    400,
  );
  await change({ ...create, parent_version: 0 }, 409);
  if (resources) {
    const { pairResources } = await import("./pair-resources.mjs");
    return pairResources(ctx, { parent, child, create, change, url });
  }
  // Simulate an incompatible legacy relationship across two distinct agents.
  const source = (id) =>
    sql(
      `UPDATE metadata.mirrors SET source_id='${id}' WHERE table_id='${child}'`,
    );
  source(otherSourceId);
  await change(create, 409);
  source(sourceId);
  await patch(child, 1, { enabled: false, schedule_transfer: "large" });
  await change({ ...create, child_version: 2 }, 409);
  const saved = await patch(child, 2, {
    schedule_transfer: "standard",
    incremental: true,
    interval_minutes: 30,
  });
  const studio = process.argv.includes("--pair-studio");
  const authorization = process.argv.includes("--pair-auth");
  const schedule = process.argv.includes("--pair-schedule");
  const recovery = process.argv.includes("--pair-recovery");
  if (authorization || schedule || recovery || studio || acceptance) {
    // Give each member its own durable grant through the session delegation trigger.
    const token = sql(
      `SELECT token_id FROM metadata.mirrors WHERE table_id='${third}'`,
    );
    sql(`UPDATE metadata.access_tokens SET session_seen=now() WHERE id='${token}';
    UPDATE metadata.mirrors SET token_id=token_id WHERE table_id IN ('${parent}','${child}');
    UPDATE metadata.access_tokens SET session_seen=NULL WHERE id='${token}'`);
    assert.equal(
      sql(
        "SELECT count(*) FROM metadata.access_tokens WHERE schedule_table IS NOT NULL AND revoked_at IS NULL",
      ),
      "2",
    );
  }
  if (acceptance) {
    const { pairAcceptance } = await import("./pair-acceptance.mjs");
    return pairAcceptance(ctx, {parent, child, read, url, change, create:{...create,child_version:saved.version}});
  }
  if (studio) {
    const { pairStudio } = await import("./pair-studio.mjs");
    return pairStudio(ctx, { parent, child, read, url, edge: create.relationship_id });
  }
  const first = await read(parent);
  // A failed outbox write must also roll back both pauses and the pair.
  sql(
    "ALTER TABLE metadata.outbox ADD CONSTRAINT reject_pair CHECK(event_type <> 'mirror.paired') NOT VALID",
  );
  await change({ ...create, child_version: saved.version }, 503);
  sql("ALTER TABLE metadata.outbox DROP CONSTRAINT reject_pair");
  assert.deepEqual((await get(root)).pairs, []);
  assert.deepEqual(await read(parent), first);
  assert.deepEqual(await read(child), saved);
  const body = {
    request_id: randomUUID(),
    change: { ...create, child_version: saved.version },
  };
  const attempts = [body, { ...body, request_id: randomUUID() }];
  const responses = await Promise.all(
    attempts.map((input) => request(root, owner, [200, 409], "POST", input)),
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const win = responses.findIndex((r) => r.status === 200);
  const { id, version, removed } = responses[win].data;
  assert.equal(version, 1);
  assert.equal(removed, false);
  assert.deepEqual(
    await change(body.change, 200, attempts[win].request_id),
    responses[win].data,
  );
  const pair = {
    id,
    version,
    relationship_id: create.relationship_id,
    parent_table: parent,
    child_table: child,
    interval_minutes: null,
    next_run_at: null,
    schedule_due_at: null,
    missed_intervals: 0,
    schedule_blocked_reason: null,
    capture_mode: "separate",
  };
  assert.deepEqual((await get(root)).pairs, [pair]);
  if (process.argv.includes("--pair-protocol")) {
    const { checkPairProtocol } = await import("./pair-protocol.mjs");
    return checkPairProtocol(ctx, { change, id, root, shared });
  }
  await change({action:"set_capture", id, expected_version:1, capture_mode:"shared_snapshot"},403);
  await change(
    {
      ...create,
      relationship_id: edge("volumes"),
      parent_version: saved.version + 1,
      child_version: 1,
    },
    409,
  );
  await patch(parent, first.version, {}, 409);
  for (const [member, prior] of [
    [parent, first],
    [child, saved],
  ]) {
    const m = await read(member);
    assert.equal(m.enabled, false);
    assert.equal(m.next_run_at, null);
    assert.equal(m.version, prior.version + 1);
    assert.equal(m.interval_minutes, prior.interval_minutes);
    assert.equal(m.incremental, prior.incremental);
    assert.equal(m.published_run_id, prior.published_run_id);
    await patch(member, m.version, {}, 409);
    await post(url(member) + "/sync", {}, 409);
  }
  assert.throws(() =>
    sql(`UPDATE metadata.mirrors SET enabled=true WHERE table_id='${child}'`),
  );
  assert.equal((await read(third)).enabled, true);
  const configure = {
    action: "configure",
    id,
    expected_version: 1,
    cadence: shared,
  };
  const key = randomUUID();
  const changed = await change(configure, 200, key);
  assert.deepEqual(changed, { id, version: 2, removed: false });
  assert.deepEqual(await change(configure, 200, key), changed);
  await change(configure, 409);
  await change({ ...configure, cadence: manual }, 409, key);
  const unpair = { action: "unpair", id, expected_version: 2 };
  await change({ ...unpair, expected_version: 1 }, 409);
  const next = (await get(root)).pairs[0].next_run_at;
  assert(Number.isFinite(Date.parse(next)));
  assert.deepEqual((await get(root)).pairs, [
    { ...pair, version: 2, interval_minutes: 20, next_run_at: next },
  ]);
  tick();
  assert.equal(
    sql(
      `SELECT count(*) FROM metadata.sync_runs WHERE table_id IN ('${parent}','${child}')`,
    ),
    "2",
  );
  if (recovery) {
    const { recoveryChecks } = await import("./pair-recovery.mjs");
    return recoveryChecks(ctx, { id, parent, child, url });
  }
  if (schedule) {
    const { scheduleChecks } = await import("./pair-schedule.mjs");
    return scheduleChecks(ctx, { id, parent, child, third, change, read, url });
  }
  if (authorization) {
    const { pairAccessChecks } = await import("./pair-access.mjs");
    await pairAccessChecks(ctx, pair);
  }
  await checkDisabled(ctx, root, unpair, configure, create);
  assert.deepEqual((await get(root)).pairs, []);
  await change(unpair, 409);
  for (const [member, prior] of [
    [parent, first],
    [child, saved],
  ]) {
    const m = await read(member);
    assert.equal(m.version, prior.version + 2);
    assert.equal(m.enabled, false);
    assert.equal(m.next_run_at, null);
    assert.equal(m.interval_minutes, prior.interval_minutes);
    assert.equal(m.incremental, prior.incremental);
    await patch(member, m.version - 1, {}, 409);
  }
  assert.equal((await patch(parent, first.version + 2, {})).enabled, true);
  console.log(
    "Pair membership, overlap, concurrent creates, legacy writes, operator controls and paused recovery passed.",
  );
}

async function checkDisabled(
  { docker, db, owner },
  root,
  unpair,
  configure,
  create,
) {
  const id = docker(
    "compose",
    "run",
    "--rm",
    "--no-deps",
    "-d",
    "-e",
    "ARCAVIN_MIRROR_PAIRS=false",
    "-e",
    "DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/" + db,
    "-p",
    "127.0.0.1::8080",
    "api",
  );
  try {
    const port = JSON.parse(docker("inspect", id))[0].NetworkSettings.Ports[
      "8080/tcp"
    ][0].HostPort;
    const base = "http://127.0.0.1:" + port;
    await waitFor(
      () =>
        fixtureFetch(base + "/health/ready").then(
          (r) => r.ok,
          () => false,
        ),
      "disabled API",
    );
    const call = (change) =>
      fixtureFetch(base + "/api/v1" + root, {
        method: change ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + owner,
          "Content-Type": "application/json",
        },
        body: change
          ? JSON.stringify({ request_id: randomUUID(), change })
          : undefined,
      });
    const list = await (await call()).json();
    assert.equal(list.enabled, false);
    assert.equal(list.pairs.length, 1);
    assert.equal((await call(create)).status, 403);
    const member = list.pairs[0].parent_table;
    const legacy = await fixtureFetch(
      base +
        "/api/v1" +
        root.replace("/sync/pairs", "/tables/" + member + "/sync"),
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + owner,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ request_id: randomUUID() }),
      },
    );
    assert.equal(legacy.status, 409);
    assert.equal(
      (await call({ ...configure, expected_version: 2 })).status,
      403,
    );
    const result = await call(unpair);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), {
      id: unpair.id,
      version: 2,
      removed: true,
    });
  } finally {
    docker("rm", "-f", id);
  }
}
