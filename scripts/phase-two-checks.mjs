import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Only called by disposable fixtures. The caller owns teardown and API restart.
export async function phaseTwoChecks({ request, owner, path }) {
  const tables = path + "/tables";
  const create = (url, body) =>
    request(url, owner, 201, "POST", { request_id: randomUUID(), ...body });
  const table = await create(tables, { name: "Acceptance " + randomUUID() });
  const url = tables + "/" + table.id;
  const schema = await create(url + "/fields", {
    expected_version: table.version, kind: "text", name: "Reference",
  });
  const key = schema.fields.find(f => f.name === "Reference").id;
  const records = url + "/records";
  const command = change => ({
    expected_version: schema.version, request_id: randomUUID(), change,
  });
  const batch = (body, status = 200, token = owner) =>
    request(records + "/batch", token, status, "POST", body);
  const dump = (status = 200) => request(records + "/export", owner, status);
  const timings = {};
  async function measure(name, work) {
    const start = performance.now();
    const result = await work();
    (timings[name] ??= []).push(performance.now() - start);
    return result;
  }

  const ids = new Map();
  let first, receipt;
  for (let i = 0; i < 5; i++) {
    const rows = Array.from({ length: 200 }, (_, j) => ({
      [key]: "item-" + (200 * i + j),
    }));
    const input = command({ operation: "create", rows });
    const result = await measure("batch", () => batch(input));
    assert.equal(result.ids.length, 200);
    result.ids.forEach((id, j) => ids.set(id, rows[j][key]));
    first ??= input;
    receipt ??= result;
  }
  assert.equal(ids.size, 1000);
  await batch(first, 401, null);
  await request(records + "/export", null, 401);
  await batch({ ...first, change: { operation: "create", rows: first.change.rows.slice(1) } }, 409);

  // The final target is stale in server lock order, after 199 valid writes.
  const targets = [...ids.keys()].sort().slice(0, 200)
    .map((id, i) => ({ id, expected_revision: i === 199 ? 2 : 1 }));
  await batch(command({ operation: "update", targets, values: { [key]: "rollback" } }), 409);
  function verify({ records: rows }) {
    assert.equal(rows.length, 1000);
    assert.equal(new Set(rows.map(r => r.id)).size, 1000);
    for (const row of rows) {
      assert.equal(row.revision, 1);
      assert.equal(row.values[key], ids.get(row.id));
    }
  }
  for (let round = 0; round < 10; round++) {
    await Promise.all(Array.from({ length: 4 }, async () => {
      const page = await measure("page", () => request(records + "?limit=100", owner));
      assert.equal(page.records.length, 100);
      assert(page.next_cursor);
    }));
  }
  for (let i = 0; i < 5; i++) verify(await measure("export", () => dump()));
  for (const [name, budget] of Object.entries({ batch: 5000, page: 1500, export: 5000 })) {
    const samples = timings[name].sort((a, b) => a - b);
    const p95 = samples[Math.ceil(samples.length * 0.95) - 1];
    console.log(name, samples.length, "samples, p95 ms", Math.ceil(p95));
    assert(p95 <= budget, name + " exceeded acceptance budget");
  }
  const extra = await batch(command({ operation: "create", rows: [{ [key]: "overflow" }] }));
  await dump(400);
  await batch(command({ operation: "delete", targets: [{ id: extra.ids[0], expected_revision: 1 }] }));
  return async () => {
    assert.deepEqual(await batch(first), receipt);
    verify(await dump());
    console.log("Phase 2 load, rollback and restart replay passed");
  };
}
