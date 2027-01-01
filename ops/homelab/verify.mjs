import { fixtureFetch, readCredential, rehearsalOrigin, rehearsalSite } from "../../scripts/fixture-io.mjs";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
const [, , mode, source] = process.argv;
const token = (site) =>
  readCredential(rehearsalSite(site) + "/access/owner.token");
const origin = rehearsalOrigin();
const home = await fixtureFetch(origin);
assert.equal(home.status, 200);
assert.match(
  home.headers.get("content-security-policy"),
  /frame-ancestors 'none'/,
);
const asset = (await home.text()).match(/src="(\/assets\/[^"]+\.js)"/)[1];
assert.equal((await fixtureFetch(origin + asset)).status, 200);
const auth = (t) => ({
  authorization: "Bearer " + t,
  "content-type": "application/json",
});
const api = origin + "/api/v1";
assert.equal((await fixtureFetch(api + "/me")).status, 401);
let root = api;
async function call(path, body, method = body ? "POST" : "GET") {
  const res = await fixtureFetch(root + path, {
    method,
    headers: auth(token(process.env.ARCAVIN_SITE)),
    body: body && JSON.stringify(body),
  });
  assert(res.ok, path + " returned " + res.status);
  return res.json();
}
if (mode === "offline") {
  const started = performance.now();
  const ready = await fixtureFetch(origin + "/health/ready", {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(ready.status, 503);
  assert.equal((await ready.json()).error.code, "dependency_unavailable");
  console.log(
    "Readiness returned 503 in",
    Math.round(performance.now() - started),
    "ms",
  );
  const result = await fixtureFetch(api + "/me", {
    headers: auth(token(source)),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(result.status, 503);
  process.exit(0);
}
const me = await call("/me");
root += "/workspaces/" + me.workspace_id;
const cmd = (b) => ({ request_id: randomUUID(), ...b });
const state = rehearsalSite(source) + "/expected.json";
const preference = (p) => [
  { field_id: p.fields[1].id, width: 240, pinned: true },
  { field_id: p.fields[0].id, width: 156, pinned: false },
];
if (mode === "seed") {
  const table = (name) => call("/tables", cmd({ name }));
  let p = await table("Projects"),
    c = await table("Services");
  const field = (t, name, kind) =>
    call(
      "/tables/" + t.id + "/fields",
      cmd({ expected_version: t.version, name, kind }),
    );
  p = await field(p, "Amount", "decimal");
  c = await field(c, "Project", "uuid");
  const path = "/tables/" + p.id;
  await call(
    path + "/variables",
    cmd({ scope: "table", name: "Rate", kind: "decimal", value: "1.2" }),
  );
  p = await call(
    path + "/formulas",
    cmd({
      name: "Total",
      expression: "{Amount} * $table.{Rate}",
      expected_version: p.version,
    }),
    "PUT",
  );
  const create = cmd({ values: { [p.fields[0].id]: "12.5" } });
  const parent = await call(path + "/records", create);
  assert.equal(
    await call(
      "/grid-layouts/table/" + p.id,
      cmd({ expected_version: 0, columns: preference(p) }),
      "PUT",
    ),
    1,
  );
  const occ = (t, x) =>
    call("/occurrences", cmd({ table_id: t.id, name: t.name, x, y: 50 }));
  const a = await occ(p, 20),
    b = await occ(c, 360);
  const rel = (kind) =>
    call(
      "/relationships",
      cmd({
        name: kind,
        kind,
        parent_occurrence: a.id,
        child_occurrence: b.id,
        expected_parent_version: p.version,
        expected_child_version: c.version,
        child_field: kind === "native" ? c.fields[0].id : null,
      }),
    );
  const native = await rel("native");
  c = await call("/tables/" + c.id);
  const platform = await rel("platform");
  const child = await call(
    "/relationships/" + native.id + "/records",
    cmd({ parent_record: parent.id, values: {} }),
  );
  await call(
    "/relationships/" + platform.id + "/links",
    cmd({ parent_record: parent.id, child_record: child.id }),
  );
  writeFileSync(
    state,
    JSON.stringify({
      p,
      c,
      parent,
      create,
      child,
      graph: await call("/relationships/graph"),
    }),
    { flag: "wx", mode: 0o600 },
  );
} else if (mode === "reconnected") {
  const { p, parent, create } = JSON.parse(readFileSync(state));
  const path = "/tables/" + p.id + "/records";
  assert.deepEqual(await call(path, create), parent);
  assert.equal((await call(path)).records.length, 1);
  const times = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    const row = await call(path + "/" + parent.id);
    times.push(performance.now() - start);
    assert.deepEqual(row.values, parent.values);
  }
  assert.deepEqual(
    (await call("/grid-layouts/table/" + p.id)).columns,
    preference(p),
  );
  await call(
    path + "/" + parent.id,
    cmd({
      expected_revision: parent.revision,
      values: { [p.fields[0].id]: "20" },
    }),
    "PATCH",
  );
  times.sort((a, b) => a - b);
  console.log(
    "20 sequential HTTPS reads, median / p95 ms",
    ((times[9] + times[10]) / 2).toFixed(1),
    times[18].toFixed(1),
  );
} else {
  assert.equal(
    (await fixtureFetch(api + "/me", { headers: auth(token(source)) })).status,
    401,
  );
  const { p, c, parent, child, graph } = JSON.parse(readFileSync(state));
  assert.deepEqual(await call("/relationships/graph"), graph);
  const mirror = (await call("/tables")).find((t) => t.name === "Warehouse");
  const rows = await call("/tables/" + mirror.id + "/records");
  assert.equal(rows.records.length, 1);
  assert.equal(rows.records[0].source.present, false);
  assert.equal((await call("/tables/" + mirror.id)).mirror.enabled, false);
  const records = "/tables/" + p.id + "/records";
  const record = records + "/" + parent.id;
  assert.deepEqual(await call("/grid-layouts/table/" + p.id), {
    version: 1,
    columns: preference(p),
  });
  const trace = () => call(record + "/formulas/" + p.fields[1].id + "/trace");
  assert.equal((await trace()).formulas[0].value, "24");
  const [change] = await call(records + "/history");
  assert.equal(change.state, "available");
  assert.deepEqual(change.record_ids, [parent.id]);
  const undo = cmd({ change_id: change.id });
  const receipt = await call(records + "/history", undo);
  assert.deepEqual(await call(records + "/history", undo), receipt);
  assert.equal((await trace()).formulas[0].value, "15");
  const restored = await call(record);
  assert.equal(restored.revision, parent.revision + 2);
  console.log(
    "Personal layout, formula trace, history and undo replay survived recovery.",
  );
  assert.deepEqual(restored.values, parent.values);
  assert.equal(Number(restored.values[p.fields[1].id]), 15);
  for (const r of graph.relationships) {
    const rows = await call("/relationships/" + r.id + "/query", {
      direction: "children",
      record_id: parent.id,
    });
    assert.deepEqual(
      rows.records.map((row) => row.id),
      [child.id],
    );
  }
  const bad = await fixtureFetch(root + "/tables/" + c.id + "/records", {
    method: "POST",
    headers: auth(token(process.env.ARCAVIN_SITE)),
    body: JSON.stringify(cmd({ values: { [c.fields[0].id]: randomUUID() } })),
  });
  assert.equal(bad.status, 409);
  await call(
    "/tables/" + p.id + "/records",
    cmd({ values: { [p.fields[0].id]: "3" } }),
  );
  console.log(
    "HTTPS, token rotation, records, computation, graph, links, FK rejection and new write passed.",
  );
}
