import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

export async function pairAccessChecks(ctx, pair) {
  const { path, owner, viewer, view, request, sql, db, docker, sourceSql } =
    ctx;
  const root = path + "/sync/pairs";
  const { id, parent_table: parent, child_table: child } = pair;
  await request(path + "/acl", owner, 204, "POST", {
    operation: "rule",
    principal_id: viewer.id,
    table_id: child,
    level: 1,
  });
  const denied = await request(root, view.token, 403);
  const probe = async (id) =>
    request(root, view.token, 403, "POST", {
      request_id: randomUUID(),
      change: {
        action: "configure",
        id,
        expected_version: 2,
        cadence: { mode: "manual" },
      },
    });
  assert.deepEqual(await probe(id), await probe(randomUUID()));
  const capture = (pairId) =>
    request(root, view.token, 403, "POST", {
      request_id: randomUUID(),
      change: {
        action: "set_capture",
        id: pairId,
        expected_version: 2,
        capture_mode: "shared_snapshot",
      },
    });
  assert.deepEqual(await capture(id), denied);
  assert.deepEqual(await capture(randomUUID()), denied);
  for (const secret of [
    parent,
    child,
    id,
    pair.relationship_id,
    "series",
    "volumes",
    "count",
    "pairs",
  ])
    assert(!JSON.stringify(denied).includes(secret));
  for (const endpoint of [
    "/sync/health",
    "/tables/" + parent + "/sync/runs",
    "/tables/" + child + "/sync/runs",
  ]) {
    assert.deepEqual(await request(path + endpoint, view.token, 403), denied);
  }
  const graph = await request(path + "/relationships/graph", view.token);
  assert(!JSON.stringify(graph).includes(parent));
  assert(!graph.relationships.some((r) => r.id === pair.relationship_id));
  for (const table of [parent, child]) {
    const where = `WHERE schedule_table='${table}'`;
    sql(`UPDATE metadata.access_tokens SET revoked_at=now() ${where}`);
    await request(root, owner, 403, "POST", {
      request_id: randomUUID(),
      change: {
        action: "configure",
        id,
        expected_version: 2,
        cadence: { mode: "manual" },
      },
    });
    sql(`UPDATE metadata.access_tokens SET revoked_at=NULL ${where}`);
    assert.equal((await request(root, owner)).pairs[0].version, 2);
  }
  // A live grant scoped to the other member cannot authorize this one.
  const grant = sql(
    `SELECT token_id FROM metadata.mirrors WHERE table_id='${parent}'`,
  );
  sql(
    `UPDATE metadata.access_tokens SET schedule_table='${child}' WHERE id='${grant}'`,
  );
  await request(root, owner, 403, "POST", {
    request_id: randomUUID(),
    change: {
      action: "configure",
      id,
      expected_version: 2,
      cadence: { mode: "manual" },
    },
  });
  sql(
    `UPDATE metadata.access_tokens SET schedule_table='${parent}' WHERE id='${grant}'`,
  );
  sourceSql(
    "BEGIN; UPDATE series SET title='South'; INSERT INTO volumes VALUES(2,1); COMMIT;",
  );
  const runFixture = (fixture) => {
    const args = [
      "test",
      "--locked",
      "-p",
      "arcavin-managed",
      "--lib",
      fixture,
      "--",
      "--ignored",
      "--nocapture",
    ];
    const vars = {
      ARCAVIN_PAIR_TEST_DB: db,
      ARCAVIN_PAIR_TEST_ID: id,
      ARCAVIN_MIRROR_PAIRS: "true",
      ARCAVIN_PAIR_SNAPSHOTS: "true",
    };
    const native =
      process.env.ARCAVIN_RUST_DOCKER !== "1" &&
      spawnSync("cargo", ["--version"]).status === 0;
    const result = native
      ? execFileSync("cargo", args, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "inherit"],
          env: {
            ...process.env,
            ...vars,
            ARCAVIN_PAIR_TEST_PORT: docker(
              "compose",
              "port",
              "database",
              "5432",
            )
              .split(":")
              .at(-1),
          },
        })
      : execFileSync(
          "docker",
          [
            "compose",
            "run",
            "--rm",
            "--no-deps",
            "-T",
            ...Object.entries(vars).flatMap(([k, v]) => ["-e", k + "=" + v]),
            "rust",
            "cargo",
            ...args,
          ],
          { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
        );
    assert.match(result, /1 passed; 0 failed/);
  };
  runFixture("pair_authorization_fixture");
  docker("stop", ctx.agent);
  await ctx.transport("poll", { protocol_version: 2 }, "agent", 200, {
    headers: {
      "content-type": "application/json",
      "arcavin-postgres-pair-snapshot": "1",
    },
  });
  runFixture("shared_snapshot_authorization_fixture");
  console.log(
    "Both grants, restricted reader, shared snapshot leases, staged revocations and final rollback passed.",
  );
}
