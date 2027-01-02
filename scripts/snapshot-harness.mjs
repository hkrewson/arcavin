import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export async function waitFor(test, reason) {
  for (let i = 0; i < 150; i++) {
    if (await test()) return;
    await delay(100);
  }
  throw Error(reason);
}

export function workerPeak({ docker, db, workerSettings = [] }) {
  const peak = Number(
    docker(
      "run",
      "--rm",
      "--network",
      "arcavin-dev_default",
      "-e",
      "DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/" + db,
      ...workerSettings.flatMap((setting) => ["-e", setting]),
      "--entrypoint",
      "/usr/local/bin/arcavin-runtime",
      process.env.ARCAVIN_TEST_IMAGE ?? "arcavin-dev-api",
      "worker-peak",
    ),
  );
  assert(peak > 0);
  return peak;
}

export function snapshotHarness({
  request,
  sql,
  docker,
  db,
  owner,
  path,
  workerSettings = [],
}) {
  const post = (url, body, status = 200, method = "POST") =>
    request(url, owner, status, method, { request_id: randomUUID(), ...body });
  const get = (url) => request(url, owner);
  const workerArgs = (settings = workerSettings) => [
    "run",
    "--rm",
    "--network",
    "arcavin-dev_default",
    "-e",
    "DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/" + db,
    ...settings.flatMap((setting) => ["-e", setting]),
    "--entrypoint",
    "/usr/local/bin/arcavin-worker",
    process.env.ARCAVIN_TEST_IMAGE ?? "arcavin-dev-api",
    "--sync-once",
  ];
  const tick = (settings) => docker(...workerArgs(settings));
  const start = async (url, version = 1) => {
    const body = { request_id: randomUUID(), transfer_version: version };
    const job = await request(url + "/sync", owner, 200, "POST", body);
    assert.equal(
      (await request(url + "/sync", owner, 200, "POST", body)).id,
      job.id,
    );
    if (version) assert.equal(job.incremental, false);
    return job.id;
  };
  const state = async (url, id) =>
    (await get(url + "/sync/runs")).find((r) => r.id === id);
  async function staged(url, id, n) {
    await waitFor(async () => {
      const r = await state(url, id);
      assert(!["failed", "cancelled"].includes(r.state), r.error ?? r.state);
      return r.state === "staged";
    }, "Snapshot did not reach staging");
    const [count, bytes, batches] = sql(
      `SELECT row_count,row_bytes+1,next_sequence FROM metadata.sync_attempts WHERE run_id='${id}'`,
    )
      .split("|")
      .map(Number);
    assert.equal(count, n);
    assert(bytes > 524288 && batches >= 2);
    console.log(n, "rows", bytes, "encoded bytes", batches, "batches");
    return bytes;
  }
  async function publish(url, id) {
    tick();
    const run = await state(url, id);
    assert.equal(run.state, "published", run.error ?? run.state);
    assert.equal((await get(url)).mirror.published_run_id, id);
    assert.equal(
      sql(`SELECT count(*) FROM metadata.sync_staging WHERE run_id='${id}'`),
      "0",
    );
    return run;
  }
  return { post, get, tick, workerArgs, start, state, staged, publish };
}
export async function publishedChecks({
  post,
  get,
  request,
  sql,
  owner,
  path,
  large,
}) {
  const original = await get(large);
  const fields = original.fields;
  const annotated = await post(
    large + "/fields",
    {
      expected_version: original.version,
      name: "Local note",
      kind: "text",
      options: [],
    },
    201,
  );
  const note = annotated.fields.find((f) => f.name === "Local note").id;
  const record = (await get(large + "/records")).records[0];
  await post(
    large + "/records/" + record.id,
    { expected_revision: record.revision, values: { [note]: "Keep" } },
    200,
    "PATCH",
  );
  const checkNote = () =>
    assert.equal(
      sql(
        `SELECT f_${note.replaceAll("-", "")} FROM workspace.t_${original.id.replaceAll("-", "")} WHERE id='${record.id}'`,
      ),
      "Keep",
    );
  const field = (name) => fields.find((f) => f.source_column === name).id;
  const dashboard = async (filters) => {
    const view = await post(path + "/views", {
      name:
        original.name + (filters.length ? " partial totals" : " all totals"),
      table_id: large.split("/").at(-1),
      expected_version: 0,
      layout: { hidden: [], sorts: [], filters },
    });
    return async () => {
      const res = await request(
        path + "/views/" + view.id + "/dashboard/export",
        owner,
        200,
        "POST",
        {
          dashboard: { expected_version: 1, panels: [] },
          blocks: [{ kind: "count" }, { kind: "sum", field: field("amount") }],
        },
      );
      return [res.summaries[0].records, Number(res.summaries[1].value)];
    };
  };
  const all = await dashboard([]),
    filtered = await dashboard([
      { field: field("id"), op: "lt", value: "10002" },
    ]);
  assert.deepEqual(await all(), [10002, 50025003]);
  assert.deepEqual(await filtered(), [10001, 50015001]);
  return { original, record, note, field, all, filtered, checkNote };
}
